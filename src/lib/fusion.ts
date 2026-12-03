/**
 * Builds the once-a-second window sent to the model server from live store state:
 * grouped model inputs plus a flat record of every current value for the CSV.
 */
import type { StoreState } from '@/store/useStore';
import type { FusionPayload, RawValue } from '@/types/assessment';
import type { TimestampedRing } from '@/lib/ringBuffer';

/** Signals older than this are treated as unavailable rather than held. */
const STALE_MS = 3000;
const MIN_EYE_WINDOW_S = 10;
const GRIP_WINDOW_SAMPLES = 1000; // 5 s at 200 Hz
const HANDS_WINDOW_SAMPLES = 2000; // 10 s at 200 Hz
const STEER_WINDOW_SAMPLES = 1000; // 10 s at 100 Hz
/** Same "any channel above" threshold the steering-wheel panel uses for hands-on. */
const HANDS_ON_PCT = 12;

function mean(values: Float64Array): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

function std(values: Float64Array): number {
  const m = mean(values);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += (values[i] - m) ** 2;
  return values.length ? Math.sqrt(sum / values.length) : 0;
}

/** Mean of the last `n` samples (about one second), or null when the ring is empty. */
function recent(ring: TimestampedRing, n: number, scale = 1): number | null {
  return ring.length > 0 ? mean(ring.val.last(n)) * scale : null;
}

type FusionInput = Pick<
  StoreState,
  | 'connectionMode' | 'hrv' | 'skinTemp' | 'irRing' | 'redRing' | 'gsrRing' | 'gsrTonicRing' | 'gsrPhasicRing'
  | 'fsrRings' | 'fsrRawRings' | 'fsrSpan' | 'lastFsrPacketAt' | 'lastImuPacketAt' | 'imuPreviewRings'
  | 'imuCalibration' | 'gameSteeringAngle' | 'eye' | 'groundTruth' | 'recording'
>;

export function buildPayload(state: FusionInput, sessionId: string, nowMs: number): FusionPayload {
  const live = state.connectionMode !== 'disconnected';
  const cameraOn = state.eye.camera === 'on';
  const f = cameraOn ? state.eye.features : null;
  const face = cameraOn ? state.eye.face : null;
  const calibrated = Boolean(f?.calibrated);

  const eye: FusionPayload['eye'] =
    f && calibrated && f.faceDetected && f.windowS >= MIN_EYE_WINDOW_S
      ? {
          perclos: f.perclos,
          blink_rate: f.blinkRate,
          mean_closure_ms: f.meanClosureMs,
          max_closure_ms: f.maxClosureMs,
          long_closures: f.longClosures,
          closed_now_ms: f.closedNowMs,
        }
      : null;

  const head: FusionPayload['head'] =
    face && calibrated
      ? {
          head_yaw_abs: Math.abs(face.yaw),
          head_pitch: face.pitch,
          gaze_x_abs: Math.abs(face.gazeX),
          gaze_y: face.gazeY,
          away_frac: face.awayFrac,
          away_now_s: face.awayNowS,
          head_nods: face.headNods,
          yawns: face.yawns,
        }
      : null;

  // Wearable: needs real inter-beat intervals (rmssd > 0), not just a connection.
  const hrv = state.hrv;
  const hrvFresh = live && nowMs - hrv.ts < STALE_MS && hrv.meanHR > 0 && hrv.rmssd > 0;
  const gsrMean = live && state.gsrTonicRing.length >= 100 ? recent(state.gsrTonicRing, 100, 0.1) : null;
  // Under ~1 mV the electrodes are effectively open, so treat it as missing, not as a real zero.
  const gsrTonic = gsrMean !== null && gsrMean >= 1 ? gsrMean : null;
  const physio: FusionPayload['physio'] = hrvFresh ? { hr: hrv.meanHR, rmssd: hrv.rmssd, gsr_tonic_mv: gsrTonic } : null;

  // Steering wheel: grip (baseline-subtracted 0.1 mV units -> mV) and steering variation.
  const fsrFresh = live && state.lastFsrPacketAt > 0 && nowMs - state.lastFsrPacketAt < STALE_MS && state.fsrRings[0].length >= 200;
  const imuFresh = live && state.lastImuPacketAt > 0 && nowMs - state.lastImuPacketAt < STALE_MS;
  let gripMean: number | null = null;
  let handsOffFrac: number | null = null;
  if (fsrFresh) {
    const channels = state.fsrRings.map((ring) => ring.val.last(HANDS_WINDOW_SAMPLES));
    const n = Math.min(...channels.map((c) => c.length));
    let off = 0;
    for (let i = 0; i < n; i++) {
      const on = channels.some((c, ch) => (c[c.length - n + i] / Math.max(50, state.fsrSpan[ch])) * 100 > HANDS_ON_PCT);
      if (!on) off++;
    }
    handsOffFrac = n > 0 ? off / n : 0;
    gripMean = state.fsrRings.reduce((sum, ring) => sum + mean(ring.val.last(GRIP_WINDOW_SAMPLES)), 0) / 4 / 10;
  }
  const steerRing = state.imuPreviewRings[3 + state.imuCalibration.steeringAxis];
  const steerStd = imuFresh && steerRing.length >= 200 ? std(steerRing.val.last(STEER_WINDOW_SAMPLES)) : null;
  const grip: FusionPayload['grip'] =
    fsrFresh || steerStd !== null ? { grip_mean_mv: gripMean, hands_off_frac: handsOffFrac, steer_rate_std: steerStd } : null;

  const phys = <T,>(v: T): T | null => (live ? v : null);
  const fsr = (i: number) => (fsrFresh ? recent(state.fsrRawRings[i], 200, 0.1) : null);
  const imu = (i: number) => (imuFresh ? recent(state.imuPreviewRings[i], 100) : null);
  const raw: Record<string, RawValue> = {
    face_detected: cameraOn ? Boolean(f?.faceDetected) : null,
    ear_left: f?.faceDetected ? state.eye.ears.left : null,
    ear_right: f?.faceDetected ? state.eye.ears.right : null,
    ear: f?.faceDetected ? f.ear : null,
    openness: f?.faceDetected && calibrated ? f.openness : null,
    total_blinks: calibrated ? f!.totalBlinks : null,
    head_yaw: face?.yaw ?? null,
    head_pitch_deg: face?.pitch ?? null,
    head_roll: face?.roll ?? null,
    gaze_x: face?.gazeX ?? null,
    gaze_y_raw: face?.gazeY ?? null,
    head_dir: face?.headDir ?? null,
    gaze_dir: face?.gazeDir ?? null,
    looking: face?.looking ?? null,
    mouth_open: face?.mouthOpen ?? null,
    hr: hrvFresh ? hrv.meanHR : null,
    rmssd: hrvFresh ? hrv.rmssd : null,
    sdnn: hrvFresh ? hrv.sdnn : null,
    pnn50: hrvFresh ? hrv.pnn50 : null,
    ppg_ir: phys(recent(state.irRing, 100)),
    ppg_red: phys(recent(state.redRing, 100)),
    gsr_raw_mv: phys(recent(state.gsrRing, 100, 0.1)),
    gsr_tonic_mv: gsrTonic,
    gsr_phasic_mv: phys(recent(state.gsrPhasicRing, 100, 0.1)),
    skin_temp: live && state.skinTemp > 0 ? state.skinTemp : null,
    fsr1_mv: fsr(0),
    fsr2_mv: fsr(1),
    fsr3_mv: fsr(2),
    fsr4_mv: fsr(3),
    grip_mean_mv: gripMean,
    acc_x: imu(0),
    acc_y: imu(1),
    acc_z: imu(2),
    gyro_x: imu(3),
    gyro_y: imu(4),
    gyro_z: imu(5),
    steering_angle: imuFresh ? state.gameSteeringAngle : null,
  };

  return {
    session_id: sessionId,
    ts: nowMs,
    demo: state.connectionMode === 'demo',
    label: state.groundTruth,
    recording: state.recording.active ? { id: state.recording.id, name: state.recording.name } : null,
    raw,
    eye,
    head,
    physio,
    grip,
  };
}

export function hasAnyModality(p: FusionPayload): boolean {
  return p.eye !== null || p.head !== null || p.physio !== null || p.grip !== null;
}
