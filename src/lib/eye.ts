/**
 * Eye-feature extraction from face landmarks.
 *
 * Pure logic only (no camera, no DOM) so it can be unit-tested:
 *  - Eye Aspect Ratio (EAR) from six landmarks per eye
 *  - Two-phase per-driver calibration (eyes open, then eyes closed)
 *  - Openness ratio = where the current EAR sits between the calibrated
 *    closed (0) and open (1) values
 *  - Blink / closure detection with hysteresis
 *  - Rolling 60 s window: blink rate, closure durations, PERCLOS
 *
 * These are research features, not a validated drowsiness measurement.
 */

export interface Pt {
  x: number;
  y: number;
}

/** MediaPipe FaceMesh indices: [outer corner, upper 1, upper 2, inner corner, lower 2, lower 1]. */
export const RIGHT_EYE_IDX = [33, 160, 158, 133, 153, 144] as const;
export const LEFT_EYE_IDX = [362, 385, 387, 263, 373, 380] as const;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** EAR = (|p2-p6| + |p3-p5|) / (2 |p1-p4|) for points ordered p1..p6. */
export function eyeAspectRatio(p: readonly Pt[]): number {
  const width = dist(p[0], p[3]);
  if (width <= 1e-9) return 0;
  return (dist(p[1], p[5]) + dist(p[2], p[4])) / (2 * width);
}

/**
 * EAR for both eyes from normalized landmarks. Width/height are needed because
 * normalized coordinates are not square unless the frame is.
 */
export function earFromLandmarks(
  landmarks: ReadonlyArray<Pt>,
  frameWidth: number,
  frameHeight: number
): { left: number; right: number; mean: number } | null {
  if (!landmarks || landmarks.length < 388) return null;
  const pick = (idx: readonly number[]) =>
    idx.map((i) => ({ x: landmarks[i].x * frameWidth, y: landmarks[i].y * frameHeight }));
  const left = eyeAspectRatio(pick(LEFT_EYE_IDX));
  const right = eyeAspectRatio(pick(RIGHT_EYE_IDX));
  return { left, right, mean: (left + right) / 2 };
}

// ── Tunable constants ──────────────────────────────────────────────────────
export const EYE_CONFIG = {
  calibOpenMs: 4000,
  /** Ignored at the start of the closed phase while the eyelids are still moving. */
  calibSettleMs: 1200,
  calibClosedMs: 3000,
  calibMinSamples: 25,
  /** Closed EAR must be at most this fraction of open EAR for a usable range. */
  calibMaxClosedRatio: 0.8,
  /** Openness below this starts a closure; above `reopen` ends it (hysteresis). */
  closeEnter: 0.3,
  reopen: 0.45,
  /** PERCLOS P80: eye counted closed when at least 80 % closed. */
  perclosOpenness: 0.2,
  /** Closures at least this long are reported as long closures, not blinks. */
  longClosureMs: 500,
  windowMs: 60_000,
  /** Frame gaps longer than this are not counted as observed time. */
  maxFrameGapMs: 250,
  /** A closure is abandoned if the face is lost for this long. */
  faceLostAbortMs: 700,
  /** Minimum observed time before rates are reported. */
  minWindowMs: 10_000,
} as const;

export type CalibrationPhase = 'none' | 'open' | 'closed' | 'done' | 'error';

export interface EyeCalibration {
  phase: CalibrationPhase;
  /** 0..1 progress through the active phase. */
  progress: number;
  earOpen: number;
  earClosed: number;
  error: string | null;
}

export interface EyeFeatures {
  faceDetected: boolean;
  calibrated: boolean;
  /** Raw mean EAR of both eyes (0 when no face). */
  ear: number;
  /** 0 = calibrated closed, 1 = calibrated open. Only meaningful when calibrated. */
  openness: number;
  /** Closures per minute over the observed window. */
  blinkRate: number;
  /** Mean closure duration in the window (ms). */
  meanClosureMs: number;
  /** Longest completed closure in the window (ms). */
  maxClosureMs: number;
  /** Closures of at least `longClosureMs` in the window. */
  longClosures: number;
  /** Fraction (0..1) of observed time with eyes at least 80 % closed. */
  perclos: number;
  /** Duration of the closure in progress, 0 when eyes are open (ms). */
  closedNowMs: number;
  /** Observed (face-visible) time inside the window, seconds. */
  windowS: number;
  /** Total closures counted since calibration. */
  totalBlinks: number;
}

export interface EyeEvent {
  type: 'blink' | 'long_closure';
  durationMs: number;
  /** Time the eyes reopened, in the tracker's time base (ms). */
  tMs: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const EMPTY_FEATURES: EyeFeatures = {
  faceDetected: false,
  calibrated: false,
  ear: 0,
  openness: 0,
  blinkRate: 0,
  meanClosureMs: 0,
  maxClosureMs: 0,
  longClosures: 0,
  perclos: 0,
  closedNowMs: 0,
  windowS: 0,
  totalBlinks: 0,
};

export class EyeTracker {
  private calib: EyeCalibration = { phase: 'none', progress: 0, earOpen: 0, earClosed: 0, error: null };
  private calibStart = 0;
  private openSamples: number[] = [];
  private closedSamples: number[] = [];

  private frames: Array<{ t: number; dt: number; p80: boolean }> = [];
  private closures: Array<{ t: number; dur: number }> = [];
  private lastFrameT = 0;
  private lastFaceT = 0;
  private closed = false;
  /** False until the eyes have been seen open: calibration ends with them shut. */
  private armed = false;
  private closeStart = 0;
  private totalBlinks = 0;
  private last: EyeFeatures = { ...EMPTY_FEATURES };

  get calibration(): EyeCalibration {
    return this.calib;
  }

  get features(): EyeFeatures {
    return this.last;
  }

  /** Begin calibration: eyes open first, then eyes closed. */
  startCalibration(tMs: number): void {
    this.calib = { phase: 'open', progress: 0, earOpen: 0, earClosed: 0, error: null };
    this.calibStart = tMs;
    this.openSamples = [];
    this.closedSamples = [];
    this.resetWindow();
  }

  /** Restore a previously measured calibration. */
  setCalibration(earOpen: number, earClosed: number): boolean {
    if (!(earOpen > 0) || !(earClosed >= 0) || earClosed > earOpen * EYE_CONFIG.calibMaxClosedRatio) return false;
    this.calib = { phase: 'done', progress: 1, earOpen, earClosed, error: null };
    this.resetWindow();
    return true;
  }

  clearCalibration(): void {
    this.calib = { phase: 'none', progress: 0, earOpen: 0, earClosed: 0, error: null };
    this.resetWindow();
  }

  private resetWindow(): void {
    this.frames = [];
    this.closures = [];
    this.closed = false;
    this.armed = false;
    this.closeStart = 0;
    this.totalBlinks = 0;
    this.lastFrameT = 0;
  }

  /**
   * Feed one video frame. `ear` is null when no face was found.
   * Returns a closure event when the eyes reopen, otherwise null.
   */
  update(ear: number | null, tMs: number, reliable = true): EyeEvent | null {
    const faceDetected = ear !== null && Number.isFinite(ear);

    if (this.calib.phase === 'open' || this.calib.phase === 'closed') {
      this.updateCalibration(faceDetected ? (ear as number) : null, tMs);
      this.last = { ...EMPTY_FEATURES, faceDetected, ear: faceDetected ? (ear as number) : 0 };
      return null;
    }

    if (this.calib.phase !== 'done') {
      this.last = { ...EMPTY_FEATURES, faceDetected, ear: faceDetected ? (ear as number) : 0 };
      return null;
    }

    let event: EyeEvent | null = null;
    let openness = this.last.openness;

    if (faceDetected && reliable) {
      const range = this.calib.earOpen - this.calib.earClosed;
      openness = Math.min(1.5, Math.max(0, ((ear as number) - this.calib.earClosed) / range));

      if (openness > EYE_CONFIG.reopen) this.armed = true;
      if (this.armed) {
        const gap = this.lastFrameT > 0 ? tMs - this.lastFrameT : 0;
        const dt = gap > 0 && gap <= EYE_CONFIG.maxFrameGapMs ? gap : 0;
        this.frames.push({ t: tMs, dt, p80: openness < EYE_CONFIG.perclosOpenness });
        this.lastFrameT = tMs;
      }
      this.lastFaceT = tMs;

      if (this.armed && !this.closed && openness < EYE_CONFIG.closeEnter) {
        this.closed = true;
        this.closeStart = tMs;
      } else if (this.closed && openness > EYE_CONFIG.reopen) {
        const dur = tMs - this.closeStart;
        this.closed = false;
        this.closures.push({ t: tMs, dur });
        this.totalBlinks++;
        event = { type: dur >= EYE_CONFIG.longClosureMs ? 'long_closure' : 'blink', durationMs: dur, tMs };
      }
    } else if (this.closed && tMs - this.lastFaceT > EYE_CONFIG.faceLostAbortMs) {
      // Face lost mid-closure: the eye state is unknown, so do not record a duration.
      this.closed = false;
    }

    const cutoff = tMs - EYE_CONFIG.windowMs;
    while (this.frames.length > 0 && this.frames[0].t < cutoff) this.frames.shift();
    while (this.closures.length > 0 && this.closures[0].t < cutoff) this.closures.shift();

    let observed = 0;
    let closedTime = 0;
    for (const f of this.frames) {
      observed += f.dt;
      if (f.p80) closedTime += f.dt;
    }
    let durSum = 0;
    let maxDur = 0;
    let longCount = 0;
    for (const c of this.closures) {
      durSum += c.dur;
      if (c.dur > maxDur) maxDur = c.dur;
      if (c.dur >= EYE_CONFIG.longClosureMs) longCount++;
    }
    const enough = observed >= EYE_CONFIG.minWindowMs;

    this.last = {
      faceDetected,
      calibrated: true,
      ear: faceDetected ? (ear as number) : 0,
      openness,
      blinkRate: enough ? this.closures.length / (observed / 60_000) : 0,
      meanClosureMs: this.closures.length > 0 ? durSum / this.closures.length : 0,
      maxClosureMs: maxDur,
      longClosures: longCount,
      perclos: observed > 0 ? closedTime / observed : 0,
      closedNowMs: this.closed ? tMs - this.closeStart : 0,
      windowS: observed / 1000,
      totalBlinks: this.totalBlinks,
    };
    return event;
  }

  private updateCalibration(ear: number | null, tMs: number): void {
    const elapsed = tMs - this.calibStart;
    const { calibOpenMs, calibSettleMs, calibClosedMs, calibMinSamples, calibMaxClosedRatio } = EYE_CONFIG;

    if (this.calib.phase === 'open') {
      if (ear !== null) this.openSamples.push(ear);
      if (elapsed < calibOpenMs) {
        this.calib = { ...this.calib, progress: elapsed / calibOpenMs };
        return;
      }
      if (this.openSamples.length < calibMinSamples) {
        this.calib = {
          ...this.calib,
          phase: 'error',
          progress: 0,
          error: 'Face was not visible long enough. Face the camera in good light and retry.',
        };
        return;
      }
      // Median is robust to the one or two blinks that happen in four seconds.
      this.calib = { ...this.calib, phase: 'closed', progress: 0, earOpen: median(this.openSamples) };
      this.calibStart = tMs;
      return;
    }

    // Closed phase
    if (ear !== null && elapsed >= calibSettleMs) this.closedSamples.push(ear);
    const total = calibSettleMs + calibClosedMs;
    if (elapsed < total) {
      this.calib = { ...this.calib, progress: elapsed / total };
      return;
    }
    if (this.closedSamples.length < calibMinSamples) {
      this.calib = {
        ...this.calib,
        phase: 'error',
        progress: 0,
        error: 'Face was lost while eyes were closed. Keep your head still and retry.',
      };
      return;
    }
    const earClosed = median(this.closedSamples);
    if (earClosed > this.calib.earOpen * calibMaxClosedRatio) {
      this.calib = {
        ...this.calib,
        phase: 'error',
        progress: 0,
        earClosed,
        error: 'Closed-eye ratio was too close to open-eye ratio. Close your eyes fully on the beep and retry.',
      };
      return;
    }
    this.calib = { ...this.calib, phase: 'done', progress: 1, earClosed, error: null };
    this.resetWindow();
  }
}
