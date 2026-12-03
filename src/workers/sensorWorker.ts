/// <reference lib="webworker" />
import { parseLine, createLossTracker, checkSeqGap, lossPercent, interpolateTimestamps } from '@/lib/parser';
import { convertRawImuAxes } from '@/lib/imu';
import {
  makePPGBandpass,
  makeGSRLowpass,
  applyFilter,
  detectPeaks,
  computeHRV,
  rejectIBIOutliers,
  computeFatigueHeuristic,
  fatigueLabel,
} from '@/lib/dsp';
import type { PhysPacket, FsrPacket, ImuPacket, ImuSample } from '@/types/packets';

const ppgFilter = makePPGBandpass(100);
const gsrFilterState = makeGSRLowpass(100);

const physTracker = createLossTracker();
const fsrTracker = createLossTracker();
const imuTracker = createLossTracker();

const MAX_IBI = 200;
const ibiRing: number[] = [];

const PPG_BUF = 1000;
const ppgBuf: number[] = [];
const ppgFiltered: number[] = [];
let totalPpgSamples = 0;
let lastPeakGlobalIdx = -1;
let lastHrvRunAt = 0;

let batchTimer: ReturnType<typeof setTimeout> | null = null;
const pendingPhys: PhysPacket[] = [];
const pendingFsr: FsrPacket[] = [];
const pendingImu: ImuPacket[] = [];

let lastHRV = { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 72 };
let skinTemp = 0;
let lastTempMs: number | null = null;

function flushBatch() {
  if (pendingPhys.length === 0 && pendingFsr.length === 0 && pendingImu.length === 0) return;

  try {
    const irSamples: Array<{ ts: number; v: number; filtered: number }> = [];
    const redSamples: Array<{ ts: number; v: number }> = [];
    const gsrSamples: Array<{ ts: number; v: number; tonic: number; phasic: number }> = [];
    const tempSamples: Array<{ ts: number; v: number }> = [];
    let latestHR = lastHRV.meanHR;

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
      const peaks = detectPeaks(ppgFiltered, 30);
      const bufStartGlobalIdx = totalPpgSamples - ppgFiltered.length;
      const newGlobalPeaks = peaks
        .map((localIdx) => bufStartGlobalIdx + localIdx)
        .filter((globalIdx) => globalIdx > lastPeakGlobalIdx);

      if (newGlobalPeaks.length > 0) {
        const rawIbis: number[] = [];
        for (const gp of newGlobalPeaks) {
          if (lastPeakGlobalIdx >= 0) {
            const ibiMs = (gp - lastPeakGlobalIdx) * 10; // 100 Hz -> ms
            if (ibiMs >= 300 && ibiMs <= 2000) rawIbis.push(ibiMs);
          }
          lastPeakGlobalIdx = gp;
        }
        const cleanIbis = rejectIBIOutliers(rawIbis);
        for (const ibi of cleanIbis) {
          ibiRing.push(ibi);
          if (ibiRing.length > MAX_IBI) ibiRing.shift();
        }
        if (ibiRing.length >= 4) {
          lastHRV = computeHRV(ibiRing);
          latestHR = lastHRV.meanHR;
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

    // Heuristic fatigue
    const hrNorm = Math.min(1, Math.max(0, (latestHR - 40) / 60));
    const hrvNorm = Math.min(1, Math.max(0, lastHRV.rmssd / 60));
    const fatigueIdx = computeFatigueHeuristic(hrNorm, hrvNorm, 0.5, 0, 0.5);
    const fatigueState = {
      index: fatigueIdx,
      label: fatigueLabel(fatigueIdx),
      source: 'heuristic' as const,
    };

    self.postMessage({
      type: 'batch',
      irSamples,
      redSamples,
      gsrSamples,
      tempSamples,
      fsrSamples,
      imuSamples,
      hrv: { ...lastHRV, ts: nowMs },
      skinTemp,
      fatigue: fatigueState,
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
