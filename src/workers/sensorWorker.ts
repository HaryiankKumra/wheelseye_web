/// <reference lib="webworker" />
import { parseLine, createLossTracker, checkSeqGap, lossPercent, interpolateTimestamps } from '@/lib/parser';
import { convertRawImuAxes } from '@/lib/imu';
import {
  makePPGBandpass,
  makeGSRLowpass,
  applyFilter,
  computeHRV,
  BeatTracker,
  estimatePulsePeriod,
  detectBeats,
} from '@/lib/dsp';
import type { PhysPacket, FsrPacket, ImuPacket, ImuSample } from '@/types/packets';

const ppgFilter = makePPGBandpass(100);
const gsrFilterState = makeGSRLowpass(100);

const physTracker = createLossTracker();
const fsrTracker = createLossTracker();
const imuTracker = createLossTracker();

const beats = new BeatTracker(100);

const PPG_BUF = 1000;
const PULSE_WINDOW = 800; // 8 s at 100 Hz
const HRV_BEATS = 60; // about the last minute of beats
const ppgBuf: number[] = [];
const ppgFiltered: number[] = [];
let totalPpgSamples = 0;
let lastBeatAt = 0;
let lastHrvRunAt = 0;

let batchTimer: ReturnType<typeof setTimeout> | null = null;
const pendingPhys: PhysPacket[] = [];
const pendingFsr: FsrPacket[] = [];
const pendingImu: ImuPacket[] = [];

// Zero until real inter-beat intervals exist; never report a placeholder heart rate.
let lastHRV = { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 0 };
let skinTemp = 0;
let lastTempMs: number | null = null;

function flushBatch() {
  if (pendingPhys.length === 0 && pendingFsr.length === 0 && pendingImu.length === 0) return;

  try {
    const irSamples: Array<{ ts: number; v: number; filtered: number }> = [];
    const redSamples: Array<{ ts: number; v: number }> = [];
    const gsrSamples: Array<{ ts: number; v: number; tonic: number; phasic: number }> = [];
    const tempSamples: Array<{ ts: number; v: number }> = [];

    for (const pkt of pendingPhys) {
      if (typeof pkt.to === 'number' && pkt.to > 0) {
        skinTemp = pkt.to;
        if (pkt.ms !== lastTempMs) {
          lastTempMs = pkt.ms;
          tempSamples.push({ ts: pkt.ts, v: pkt.to });
        }
      }

      const ir = Array.isArray(pkt.ir) ? pkt.ir : [];
      if (ir.length > 0) {
        const irTs = interpolateTimestamps(pkt.i0, pkt.ts, ir.length, 100);
        for (let i = 0; i < ir.length; i++) {
          const filt = applyFilter(ppgFilter, ir[i]);
          ppgBuf.push(ir[i]);
          ppgFiltered.push(filt);
          totalPpgSamples++;
          if (ppgBuf.length > PPG_BUF) {
            ppgBuf.shift();
            ppgFiltered.shift();
          }
          irSamples.push({ ts: irTs[i], v: ir[i], filtered: filt });
        }
      }

      const gsr = Array.isArray(pkt.gsr) ? pkt.gsr : [];
      if (gsr.length > 0) {
        const gsrTs = interpolateTimestamps(pkt.g0, pkt.ts, gsr.length, 100);
        for (let i = 0; i < gsr.length; i++) {
          const tonic = applyFilter([gsrFilterState], gsr[i]);
          const phasic = gsr[i] - tonic;
          gsrSamples.push({ ts: gsrTs[i], v: gsr[i], tonic, phasic });
        }
      }

      const red = Array.isArray(pkt.red) ? pkt.red : [];
      if (red.length > 0) {
        const redTs = interpolateTimestamps(pkt.i0, pkt.ts, red.length, 100);
        for (let i = 0; i < red.length; i++) {
          redSamples.push({ ts: redTs[i], v: red[i] });
        }
      }
    }

    // Incremental peak detection + HRV throttled to ~4 Hz
    const nowMs = Date.now();
    if (ppgFiltered.length >= 100 && nowMs - lastHrvRunAt >= 250) {
      lastHrvRunAt = nowMs;
      const bufStartGlobalIdx = totalPpgSamples - ppgFiltered.length;
      // Most recent 8 s, skipping the first ~2 s after start while the filter settles.
      const window = ppgFiltered.slice(-PULSE_WINDOW);
      const pulse = totalPpgSamples > 200 ? estimatePulsePeriod(window, 100) : null;
      if (pulse) {
        const windowStart = ppgFiltered.length - window.length;
        // Only peaks old enough that a larger neighbour can no longer replace them.
        const settled = ppgFiltered.length - Math.round(0.6 * pulse.periodSamples) - 2;
        const peaks = detectBeats(window, pulse.periodSamples)
          .map((i) => windowStart + i)
          .filter((i) => i < settled)
          .map((i) => bufStartGlobalIdx + i);
        if (beats.addPeaks(peaks, pulse.periodSamples * 10) > 0) {
          lastBeatAt = nowMs;
          if (beats.ibis.length >= 8) lastHRV = computeHRV(beats.ibis.slice(-HRV_BEATS));
        }
      }
    }

    // Process FSR
    const fsrSamples: Array<{ ts: number; ch: [number, number, number, number] }> = [];
    for (const pkt of pendingFsr) {
      const rows = Array.isArray(pkt.f) ? pkt.f : [];
      if (rows.length === 0) continue;
      const timestamps = interpolateTimestamps(pkt.i0, pkt.ts, rows.length, 200);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!Array.isArray(row) || row.length < 4) continue;
        fsrSamples.push({
          ts: timestamps[i],
          ch: [row[0], row[1], row[2], row[3]],
        });
      }
    }

    // Process IMU
    const imuSamples: ImuSample[] = [];
    for (const pkt of pendingImu) {
      const rows = Array.isArray(pkt.a) ? pkt.a : [];
      if (rows.length === 0) continue;
      const timestamps = interpolateTimestamps(pkt.i0, pkt.ts, rows.length, 100);
      for (let i = 0; i < rows.length; i++) {
        imuSamples.push({
          ts: timestamps[i],
          axes: convertRawImuAxes(rows[i]),
        });
      }
    }

    self.postMessage({
      type: 'batch',
      irSamples,
      redSamples,
      gsrSamples,
      tempSamples,
      fsrSamples,
      imuSamples,
      hrv: { ...lastHRV, ts: lastBeatAt },
      skinTemp,
      physLoss: lossPercent(physTracker),
      fsrLoss: lossPercent(fsrTracker),
      imuLoss: lossPercent(imuTracker),
    });
  } finally {
    pendingPhys.length = 0;
    pendingFsr.length = 0;
    pendingImu.length = 0;
  }
}

self.addEventListener('message', (e: MessageEvent) => {
  const { type, data } = e.data;

  if (type === 'line') {
    const pkt = parseLine(data);
    if (!pkt) return;

    if (pkt.k === 'phys') {
      checkSeqGap(physTracker, pkt.seq);
      pendingPhys.push(pkt);
    } else if (pkt.k === 'fsr') {
      checkSeqGap(fsrTracker, pkt.seq);
      pendingFsr.push(pkt);
    } else if (pkt.k === 'imu') {
      if (
        !Array.isArray(pkt.a) ||
        pkt.a.some(
          (row) => !Array.isArray(row) || row.length !== 6 || row.some((value) => !Number.isFinite(value))
        )
      ) {
        return;
      }
      checkSeqGap(imuTracker, pkt.seq);
      pendingImu.push(pkt);
    } else if (pkt.k === 'hb') {
      self.postMessage({ type: 'hb', data: pkt });
    } else if (pkt.k === 'boot') {
      self.postMessage({ type: 'boot', data: pkt });
    }

    if (!batchTimer) {
      batchTimer = setTimeout(() => {
        batchTimer = null;
        flushBatch();
      }, 40); // ~25 Hz worker batch
    }
  } else if (type === 'zero_fsr') {
    self.postMessage({ type: 'zero_fsr_ack' });
  } else if (type === 'flush') {
    flushBatch();
  }
});
