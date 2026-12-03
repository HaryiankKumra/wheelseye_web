import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { TimestampedRing } from '@/lib/ringBuffer';
import { computePlaneTiltDeg, wrapAngle180 } from '@/lib/imu';
import { DEFAULT_FSR_SPAN } from '@/lib/grip';
import type { FatigueState, LinkHealth } from '@/types/packets';
import type { EyeCalibration, EyeFeatures } from '@/lib/eye';
import type { TimelineEvent } from '@/types/events';
import type { Assessment, GroundTruth, ModelServerStatus } from '@/types/assessment';
import type { FaceFeatures } from '@/lib/face';

const MAX_EVENTS = 200;

export interface EyeState {
  camera: 'off' | 'starting' | 'on' | 'error';
  error: string | null;
  fps: number;
  calibration: EyeCalibration;
  features: EyeFeatures | null;
  face: FaceFeatures | null;
  ears: { left: number; right: number };
}

export interface RecordingState {
  active: boolean;
  id: string;
  name: string;
  startedAt: number;
  /** Rows the server confirmed it wrote for this recording. */
  rows: number;
}

const INITIAL_EYE: EyeState = {
  camera: 'off',
  error: null,
  fps: 0,
  calibration: { phase: 'none', progress: 0, earOpen: 0, earClosed: 0, error: null },
  features: null,
  face: null,
  ears: { left: 0, right: 0 },
};

const PPG_CAP = 8000;
const GSR_CAP = 8000;
const FSR_CAP = 16000;
const TEMP_CAP = 200;
const IMU_CAP = 6000;
const IMU_CALIBRATION_MIN_SAMPLES = 500;
const STEERING_RATE_DEADZONE_DPS = 1.5;
const STEERING_RATE_SMOOTHING_SECONDS = 0.04;

type ImuCalibrationStatus = 'uncalibrated' | 'calibrating' | 'calibrated' | 'error';
export type WheelTrackingMode = 'fusion' | 'calibrated';

interface ImuCalibration {
  status: ImuCalibrationStatus;
  startedAt: number | null;
  sampleCount: number;
  gyroBias: [number, number, number];
  steeringAngle: number;
  steeringRateDps: number;
  steeringAxis: 0 | 1 | 2;
  steeringSign: 1 | -1;
  error: string | null;
}

function createImuRings(): [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing] {
  return [
    new TimestampedRing(IMU_CAP),
    new TimestampedRing(IMU_CAP),
    new TimestampedRing(IMU_CAP),
    new TimestampedRing(IMU_CAP),
    new TimestampedRing(IMU_CAP),
    new TimestampedRing(IMU_CAP),
  ];
}

function createFsrRings(): [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing] {
  return [
    new TimestampedRing(FSR_CAP),
    new TimestampedRing(FSR_CAP),
    new TimestampedRing(FSR_CAP),
    new TimestampedRing(FSR_CAP),
  ];
}

export interface SessionMeta {
  id: string | null;
  driverName: string;
  vehicle: string;
  notes: string;
  tags: string[];
  startedAt: number | null; // ms epoch
  recording: boolean;
  paused: boolean;
}

export interface StoreState {
  // Connection
  connectionMode: 'disconnected' | 'serial' | 'demo';
  serialStatus: string;
  deviceMac: string;

  // Live data rings
  irRing: TimestampedRing;
  redRing: TimestampedRing;
  irFiltRing: TimestampedRing;
  gsrRing: TimestampedRing;
  gsrTonicRing: TimestampedRing;
  gsrPhasicRing: TimestampedRing;
  tempRing: TimestampedRing;
  fsrRings: [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing];
  fsrRawRings: [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing];
  imuRings: ReturnType<typeof createImuRings>;
  imuPreviewRings: ReturnType<typeof createImuRings>;
  fsrBaseline: [number, number, number, number];
  fsrSpan: [number, number, number, number];
  imuCalibration: ImuCalibration;
  wheelTrackingMode: WheelTrackingMode;
  gameSteeringAngle: number;
  gameSteeringRateDps: number;
  lastImuPacketAt: number;
  lastFsrPacketAt: number;

  // Computed
  hrv: { rmssd: number; sdnn: number; pnn50: number; meanHR: number; ts: number };
  skinTemp: number;
  fatigue: FatigueState;
  linkHealth: { phys: Partial<LinkHealth>; fsr: Partial<LinkHealth>; imu: Partial<LinkHealth> };

  // Camera eye tracking + fused drowsiness assessment
  eye: EyeState;
  assessment: Assessment | null;
  modelServer: ModelServerStatus;
  /** Optional self-reported ground truth sent with each window for later training. */
  groundTruth: GroundTruth;
  recording: RecordingState;
  alertsMuted: boolean;
  events: TimelineEvent[];

  // Session
  session: SessionMeta;
  windowSeconds: number;

  // UI
  nightMode: boolean;

  // Actions
  setConnectionMode: (mode: StoreState['connectionMode']) => void;
  setSerialStatus: (s: string) => void;
  setDeviceMac: (mac: string) => void;
  pushBatch: (batch: any) => void;
  setHRV: (hrv: StoreState['hrv']) => void;
  setSkinTemp: (t: number) => void;
  setFatigue: (f: FatigueState) => void;
  setLinkHealth: (lh: Partial<StoreState['linkHealth']>) => void;
  setEye: (e: Partial<EyeState>) => void;
  setAssessment: (a: Assessment | null) => void;
  setModelServer: (m: Partial<ModelServerStatus>) => void;
  setGroundTruth: (g: GroundTruth) => void;
  startRecording: (name: string) => void;
  stopRecording: () => void;
  countRecordedRow: () => void;
  setAlertsMuted: (muted: boolean) => void;
  addEvent: (e: Omit<TimelineEvent, 'id'>) => void;
  setSession: (s: Partial<SessionMeta>) => void;
  setWindowSeconds: (n: number) => void;
  setNightMode: (v: boolean) => void;
  setWheelTrackingMode: (mode: WheelTrackingMode) => void;
  startImuCalibration: () => void;
  finishImuCalibration: () => boolean;
  centerSteeringWheel: () => void;
  setSteeringSign: (sign: 1 | -1) => void;
  setSteeringAxis: (axis: 0 | 1 | 2) => void;
  calibrateFsrBaseline: () => boolean;
  resetFsrBaseline: () => void;
  resetSession: () => void;
}

let imuCalibrationSums: [number, number, number] = [0, 0, 0];
let imuCalibrationCount = 0;
let lastImuTs = 0;
let lastGameImuTs = 0;
let filteredSteeringRate = 0;
let tiltZeroDeg: number | null = null;
let autoGyroBias: [number, number, number] = [0, 0, 0];
let autoGyroBiasInit = false;

export const useStore = create<StoreState>()(
  subscribeWithSelector((set, get) => ({
    connectionMode: 'disconnected',
    serialStatus: '',
    deviceMac: '',

    irRing: new TimestampedRing(PPG_CAP),
    redRing: new TimestampedRing(PPG_CAP),
    irFiltRing: new TimestampedRing(PPG_CAP),
    gsrRing: new TimestampedRing(GSR_CAP),
    gsrTonicRing: new TimestampedRing(GSR_CAP),
    gsrPhasicRing: new TimestampedRing(GSR_CAP),
    tempRing: new TimestampedRing(TEMP_CAP),
    fsrRings: createFsrRings(),
    fsrRawRings: createFsrRings(),
    imuRings: createImuRings(),
    imuPreviewRings: createImuRings(),
    fsrBaseline: [0, 0, 0, 0],
    fsrSpan: [DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN],
    lastImuPacketAt: 0,
    lastFsrPacketAt: 0,
    wheelTrackingMode: 'fusion',
    gameSteeringAngle: 0,
    gameSteeringRateDps: 0,
    imuCalibration: {
      status: 'uncalibrated',
      startedAt: null,
      sampleCount: 0,
      gyroBias: [0, 0, 0],
      steeringAngle: 0,
      steeringRateDps: 0,
      steeringAxis: 2,
      steeringSign: -1,
      error: null,
    },

    hrv: { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 0, ts: 0 },
    skinTemp: 0,
    fatigue: { index: 0, label: 'NO_DATA', source: 'none' },
    linkHealth: { phys: {}, fsr: {}, imu: {} },
    eye: INITIAL_EYE,
    assessment: null,
    modelServer: { online: false, info: null, lastError: null, latencyMs: 0, csvRows: 0 },
    groundTruth: null,
    recording: { active: false, id: '', name: '', startedAt: 0, rows: 0 },
    alertsMuted: false,
    events: [],

    session: {
      id: null,
      driverName: '',
      vehicle: '',
      notes: '',
      tags: [],
      startedAt: null,
      recording: false,
      paused: false,
    },
    windowSeconds: 30,
    nightMode: false,

    setConnectionMode: (mode) => set({ connectionMode: mode }),
    setSerialStatus: (serialStatus) => set({ serialStatus }),
    setDeviceMac: (deviceMac) => set({ deviceMac }),
    setWheelTrackingMode: (wheelTrackingMode) => set({ wheelTrackingMode }),

    pushBatch: (batch) => {
      const state = get();
      for (const s of batch.irSamples ?? []) {
        state.irRing.push(s.ts, s.v);
        state.irFiltRing.push(s.ts, s.filtered);
      }
      for (const s of batch.redSamples ?? []) {
        state.redRing.push(s.ts, s.v);
      }
      for (const s of batch.gsrSamples ?? []) {
        state.gsrRing.push(s.ts, s.v);
        state.gsrTonicRing.push(s.ts, s.tonic);
        state.gsrPhasicRing.push(s.ts, s.phasic);
      }
      for (const s of batch.tempSamples ?? []) {
        state.tempRing.push(s.ts, s.v);
      }

      const fsrSamples = batch.fsrSamples ?? [];
      let nextSpan: [number, number, number, number] | null = null;
      for (const s of fsrSamples) {
        for (let i = 0; i < 4; i++) {
          const rawVal = s.ch[i];
          const deltaVal = Math.max(0, rawVal - state.fsrBaseline[i]);
          state.fsrRawRings[i].push(s.ts, rawVal);
          state.fsrRings[i].push(s.ts, deltaVal);
          const curSpan = (nextSpan ?? state.fsrSpan)[i];
          if (deltaVal > curSpan) {
            if (!nextSpan) nextSpan = [...state.fsrSpan] as [number, number, number, number];
            nextSpan[i] = deltaVal;
          }
        }
      }

      const next: Partial<StoreState> = {};
      if (fsrSamples.length > 0) {
        next.lastFsrPacketAt = Date.now();
        if (nextSpan) next.fsrSpan = nextSpan;
      }

      const imuSamples = batch.imuSamples ?? [];
      let steeringAngle = state.imuCalibration.steeringAngle;
      let gameAngle = state.gameSteeringAngle;
      let latestGameRate = state.gameSteeringRateDps;

      for (const sample of imuSamples) {
        for (let axis = 0; axis < 6; axis++) {
          state.imuPreviewRings[axis].push(sample.ts, sample.axes[axis]);
        }

        // Game-mode complementary tilt + gyro fusion (works immediately without waiting 5s)
        const axis = state.imuCalibration.steeringAxis;
        if (!autoGyroBiasInit) {
          autoGyroBias = [sample.axes[3], sample.axes[4], sample.axes[5]];
          autoGyroBiasInit = true;
        }
        const bias =
          state.imuCalibration.status === 'calibrated'
            ? state.imuCalibration.gyroBias
            : autoGyroBias;

        // Slowly track stationary resting bias when uncalibrated
        if (state.imuCalibration.status !== 'calibrated') {
          for (let a = 0; a < 3; a++) {
            const diff = sample.axes[a + 3] - autoGyroBias[a];
            if (Math.abs(diff) < 2.5) {
              autoGyroBias[a] += diff * 0.01;
            }
          }
        }

        const rawRate = (sample.axes[axis + 3] - bias[axis]) * state.imuCalibration.steeringSign;
        latestGameRate = Math.abs(rawRate) < 1.2 ? 0 : rawRate;

        const planeTilt = computePlaneTiltDeg(sample.axes, axis);
        if (planeTilt !== null && tiltZeroDeg === null) {
          tiltZeroDeg = planeTilt;
        }

        if (lastGameImuTs > 0) {
          const dt = (sample.ts - lastGameImuTs) / 1_000_000;
          if (dt > 0 && dt <= 0.1) {
            const gyroStep = gameAngle + latestGameRate * dt;
            if (planeTilt !== null && tiltZeroDeg !== null) {
              const tiltDelta = wrapAngle180(planeTilt - tiltZeroDeg) * state.imuCalibration.steeringSign;
              // Complementary filter: responsive gyro + drift-free gravity projection
              const shortestDelta = wrapAngle180(tiltDelta - gyroStep);
              gameAngle = Math.max(-180, Math.min(180, gyroStep + 0.08 * shortestDelta));
            } else {
              gameAngle = Math.max(-540, Math.min(540, gyroStep));
            }
          }
        }
        lastGameImuTs = sample.ts;
      }

      if (imuSamples.length > 0) {
        next.lastImuPacketAt = Date.now();
        next.gameSteeringAngle = gameAngle;
        next.gameSteeringRateDps = latestGameRate;
      }

      if (state.imuCalibration.status === 'calibrating') {
        for (const sample of imuSamples) {
          imuCalibrationSums[0] += sample.axes[3];
          imuCalibrationSums[1] += sample.axes[4];
          imuCalibrationSums[2] += sample.axes[5];
          imuCalibrationCount++;
        }
        if (imuSamples.length > 0) {
          next.imuCalibration = {
            ...state.imuCalibration,
            sampleCount: imuCalibrationCount,
          };
        }
      } else if (state.imuCalibration.status === 'calibrated') {
        for (const sample of imuSamples) {
          for (let axis = 0; axis < 6; axis++) {
            state.imuRings[axis].push(sample.ts, sample.axes[axis]);
          }
          if (lastImuTs > 0) {
            const dt = (sample.ts - lastImuTs) / 1_000_000;
            if (dt > 0 && dt <= 0.1) {
              const axis = state.imuCalibration.steeringAxis;
              const rate = (sample.axes[axis + 3] - state.imuCalibration.gyroBias[axis]) * state.imuCalibration.steeringSign;
              const alpha = Math.exp(-dt / STEERING_RATE_SMOOTHING_SECONDS);
              filteredSteeringRate = alpha * filteredSteeringRate + (1 - alpha) * rate;
              const stableRate = Math.abs(filteredSteeringRate) < STEERING_RATE_DEADZONE_DPS ? 0 : filteredSteeringRate;
              steeringAngle = Math.max(-540, Math.min(540, steeringAngle + stableRate * dt));
            }
          }
          lastImuTs = sample.ts;
        }
        if (imuSamples.length > 0) {
          next.imuCalibration = {
            ...state.imuCalibration,
            steeringAngle,
            steeringRateDps: Math.abs(filteredSteeringRate) < STEERING_RATE_DEADZONE_DPS ? 0 : filteredSteeringRate,
          };
        }
      }

      if (batch.hrv) {
        const prev = state.hrv;
        if (
          Math.abs(batch.hrv.meanHR - prev.meanHR) >= 0.2 ||
          Math.abs(batch.hrv.rmssd - prev.rmssd) >= 0.1 ||
          batch.hrv.ts !== prev.ts
        ) {
          next.hrv = batch.hrv;
        }
      }
      if (batch.skinTemp !== undefined && batch.skinTemp > 0 && batch.skinTemp !== state.skinTemp) {
        next.skinTemp = batch.skinTemp;
      }
      if (Object.keys(next).length > 0) {
        set(next);
      }
    },

    setHRV: (hrv) => set({ hrv }),
    setSkinTemp: (skinTemp) => set({ skinTemp }),
    setFatigue: (fatigue) => set({ fatigue }),
    setLinkHealth: (lh) => set((s) => ({ linkHealth: { ...s.linkHealth, ...lh } })),
    setEye: (e) => set((s) => ({ eye: { ...s.eye, ...e } })),
    setAssessment: (assessment) => set({ assessment }),
    setModelServer: (m) => set((s) => ({ modelServer: { ...s.modelServer, ...m } })),
    setGroundTruth: (groundTruth) => set({ groundTruth }),
    startRecording: (name) =>
      set({ recording: { active: true, id: new Date().toISOString().replace(/[:.]/g, '-'), name, startedAt: Date.now(), rows: 0 } }),
    stopRecording: () => set((s) => ({ recording: { ...s.recording, active: false } })),
    setAlertsMuted: (alertsMuted) => set({ alertsMuted }),
    countRecordedRow: () => set((s) => ({ recording: { ...s.recording, rows: s.recording.rows + 1 } })),
    addEvent: (e) =>
      set((s) => ({
        events: [...s.events.slice(-(MAX_EVENTS - 1)), { ...e, id: `${e.ts_us}-${e.type}-${s.events.length}` }],
      })),
    setSession: (s) => set((prev) => ({ session: { ...prev.session, ...s } })),
    setWindowSeconds: (windowSeconds) => set({ windowSeconds }),
    setNightMode: (nightMode) => set({ nightMode }),

    startImuCalibration: () => {
      imuCalibrationSums = [0, 0, 0];
      imuCalibrationCount = 0;
      lastImuTs = 0;
      filteredSteeringRate = 0;
      const steeringSign = get().imuCalibration.steeringSign;
      const steeringAxis = get().imuCalibration.steeringAxis;
      set({
        imuRings: createImuRings(),
        imuPreviewRings: createImuRings(),
        imuCalibration: {
          status: 'calibrating',
          startedAt: Date.now(),
          sampleCount: 0,
          gyroBias: [0, 0, 0],
          steeringAngle: 0,
          steeringRateDps: 0,
          steeringAxis,
          steeringSign,
          error: null,
        },
      });
    },

    finishImuCalibration: () => {
      if (imuCalibrationCount < IMU_CALIBRATION_MIN_SAMPLES) {
        set((state) => ({
          imuCalibration: {
            ...state.imuCalibration,
            status: 'error',
            error: `Only ${imuCalibrationCount} IMU samples received; at least ${IMU_CALIBRATION_MIN_SAMPLES} are needed. Check the IMU connection and retry.`,
          },
        }));
        return false;
      }
      const gyroBias: [number, number, number] = [
        imuCalibrationSums[0] / imuCalibrationCount,
        imuCalibrationSums[1] / imuCalibrationCount,
        imuCalibrationSums[2] / imuCalibrationCount,
      ];
      lastImuTs = 0;
      filteredSteeringRate = 0;
      set((state) => ({
        imuCalibration: {
          ...state.imuCalibration,
          status: 'calibrated',
          gyroBias,
          steeringAngle: 0,
          steeringRateDps: 0,
          error: null,
        },
      }));
      return true;
    },

    centerSteeringWheel: () => {
      lastImuTs = 0;
      lastGameImuTs = 0;
      filteredSteeringRate = 0;
      const state = get();
      const latestAxes = state.imuPreviewRings.map((ring) => (ring.length > 0 ? ring.val.last(1)[0] : 0)) as [number, number, number, number, number, number];
      tiltZeroDeg = computePlaneTiltDeg(latestAxes, state.imuCalibration.steeringAxis);
      set((s) => ({
        gameSteeringAngle: 0,
        gameSteeringRateDps: 0,
        imuCalibration: { ...s.imuCalibration, steeringAngle: 0, steeringRateDps: 0 },
      }));
    },

    setSteeringSign: (steeringSign) => {
      lastImuTs = 0;
      lastGameImuTs = 0;
      filteredSteeringRate = 0;
      set((state) => ({
        gameSteeringAngle: 0,
        gameSteeringRateDps: 0,
        imuCalibration: { ...state.imuCalibration, steeringAngle: 0, steeringRateDps: 0, steeringSign },
      }));
    },

    setSteeringAxis: (steeringAxis) => {
      lastImuTs = 0;
      lastGameImuTs = 0;
      filteredSteeringRate = 0;
      const state = get();
      const latestAxes = state.imuPreviewRings.map((ring) => (ring.length > 0 ? ring.val.last(1)[0] : 0)) as [number, number, number, number, number, number];
      tiltZeroDeg = computePlaneTiltDeg(latestAxes, steeringAxis);
      set((s) => ({
        gameSteeringAngle: 0,
        gameSteeringRateDps: 0,
        imuCalibration: { ...s.imuCalibration, steeringAngle: 0, steeringRateDps: 0, steeringAxis },
      }));
    },

    calibrateFsrBaseline: () => {
      const state = get();
      if (state.fsrRawRings.some((ring) => ring.length < 20)) return false;
      const fsrBaseline = state.fsrRawRings.map((ring) => average(ring.val.last(200))) as [number, number, number, number];
      set({
        fsrBaseline,
        fsrSpan: [DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN],
      });
      return true;
    },

    resetFsrBaseline: () => {
      set({
        fsrBaseline: [0, 0, 0, 0],
        fsrSpan: [DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN],
      });
    },

    resetSession: () => {
      imuCalibrationSums = [0, 0, 0];
      imuCalibrationCount = 0;
      lastImuTs = 0;
      lastGameImuTs = 0;
      filteredSteeringRate = 0;
      tiltZeroDeg = null;
      autoGyroBias = [0, 0, 0];
      autoGyroBiasInit = false;
      set((s) => ({
        irRing: new TimestampedRing(PPG_CAP),
        redRing: new TimestampedRing(PPG_CAP),
        irFiltRing: new TimestampedRing(PPG_CAP),
        gsrRing: new TimestampedRing(GSR_CAP),
        gsrTonicRing: new TimestampedRing(GSR_CAP),
        gsrPhasicRing: new TimestampedRing(GSR_CAP),
        tempRing: new TimestampedRing(TEMP_CAP),
        fsrRings: createFsrRings(),
        fsrRawRings: createFsrRings(),
        imuRings: createImuRings(),
        imuPreviewRings: createImuRings(),
        fsrBaseline: [0, 0, 0, 0],
        fsrSpan: [DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN, DEFAULT_FSR_SPAN],
        lastImuPacketAt: 0,
        lastFsrPacketAt: 0,
        hrv: { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 0, ts: 0 },
        events: [],
        gameSteeringAngle: 0,
        gameSteeringRateDps: 0,
        imuCalibration:
          s.imuCalibration.status === 'calibrating'
            ? {
                ...s.imuCalibration,
                status: 'uncalibrated',
                startedAt: null,
                sampleCount: 0,
                gyroBias: [0, 0, 0],
                steeringAngle: 0,
                steeringRateDps: 0,
                error: null,
              }
            : { ...s.imuCalibration, steeringAngle: 0, steeringRateDps: 0 },
        session: { ...s.session, id: null, startedAt: null, recording: false, paused: false },
      }));
    },
  }))
);

function average(values: Float64Array): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
