/**
 * Head pose, gaze direction, yawns and head nods from MediaPipe face output.
 * Pure logic (no camera, no DOM).
 *
 * All directions are the DRIVER'S own left / right / up / down, measured
 * relative to the neutral pose captured while calibrating (looking ahead).
 */
import type { Pt } from '@/lib/eye';

export type Direction = 'CENTER' | 'LEFT' | 'RIGHT' | 'UP' | 'DOWN';

export interface FaceRaw {
  /** Degrees. yaw + = driver's left, pitch + = up. */
  yaw: number;
  pitch: number;
  roll: number;
  /** About -1..1. x + = driver's left, y + = up. */
  gazeX: number;
  gazeY: number;
  /** 0..1 jaw opening. */
  mouthOpen: number;
}

export interface Neutral {
  yaw: number;
  pitch: number;
  roll: number;
  gazeX: number;
  gazeY: number;
}

export interface FaceFeatures extends FaceRaw {
  headDir: Direction;
  gazeDir: Direction;
  /** Head direction if turned, otherwise gaze direction. */
  looking: Direction;
  awayNowS: number;
  /** Fraction (0..1) of the last 60 s not looking ahead. */
  awayFrac: number;
  headNods: number;
  yawns: number;
}

export const FACE_CONFIG = {
  headYawDeg: 20,
  headPitchDeg: 15,
  gazeX: 0.22,
  gazeY: 0.3,
  /** Beyond these the eye aspect ratio is unreliable. */
  eyeUnreliableYawDeg: 35,
  eyeUnreliablePitchDeg: 30,
  yawnOpen: 0.5,
  yawnMs: 1500,
  nodDeg: 15,
  nodMinMs: 300,
  nodMaxMs: 3000,
  windowMs: 60_000,
  maxFrameGapMs: 250,
} as const;

export const NO_NEUTRAL: Neutral = { yaw: 0, pitch: 0, roll: 0, gazeX: 0, gazeY: 0 };

const DEG = 180 / Math.PI;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Euler angles from MediaPipe's column-major 4x4 facial transformation matrix. */
export function headPose(m: ArrayLike<number>): { yaw: number; pitch: number; roll: number } {
  const scale = Math.hypot(m[8], m[9], m[10]) || 1;
  return {
    yaw: Math.atan2(m[8], m[10]) * DEG,
    pitch: Math.asin(clamp(m[9] / scale, -1, 1)) * DEG,
    roll: Math.atan2(m[1], m[0]) * DEG,
  };
}

/**
 * Horizontal gaze from iris position between the eye corners (unmirrored frame:
 * image right is the driver's left); vertical gaze from blendshapes.
 */
export function gaze(landmarks: ReadonlyArray<Pt>, shapes: Record<string, number>): { gazeX: number; gazeY: number } {
  let gazeX = 0;
  if (landmarks.length >= 478) {
    const offset = (cornerA: number, cornerB: number, iris: number) => {
      const lo = Math.min(landmarks[cornerA].x, landmarks[cornerB].x);
      const width = Math.abs(landmarks[cornerA].x - landmarks[cornerB].x);
      return width > 1e-6 ? ((landmarks[iris].x - lo) / width - 0.5) * 2 : 0;
    };
    gazeX = (offset(33, 133, 468) + offset(362, 263, 473)) / 2;
  }
  const s = (name: string) => shapes[name] ?? 0;
  const gazeY = (s('eyeLookUpLeft') + s('eyeLookUpRight') - s('eyeLookDownLeft') - s('eyeLookDownRight')) / 2;
  return { gazeX, gazeY };
}

function dominant(x: number, y: number, limitX: number, limitY: number): Direction {
  const rx = Math.abs(x) / limitX;
  const ry = Math.abs(y) / limitY;
  if (rx < 1 && ry < 1) return 'CENTER';
  if (rx >= ry) return x > 0 ? 'LEFT' : 'RIGHT';
  return y > 0 ? 'UP' : 'DOWN';
}

export class FaceTracker {
  neutral: Neutral = { ...NO_NEUTRAL };
  private frames: Array<{ t: number; dt: number; away: boolean }> = [];
  private nods: number[] = [];
  private yawnTimes: number[] = [];
  private lastT = 0;
  private awaySince: number | null = null;
  private nodSince: number | null = null;
  private yawnSince: number | null = null;
  private yawnCounted = false;

  reset(): void {
    this.frames = [];
    this.nods = [];
    this.yawnTimes = [];
    this.lastT = 0;
    this.awaySince = this.nodSince = this.yawnSince = null;
    this.yawnCounted = false;
  }

  /** Feed one frame; null when no face is visible. */
  update(raw: FaceRaw | null, tMs: number): FaceFeatures | null {
    if (!raw) {
      this.lastT = 0;
      this.awaySince = this.nodSince = this.yawnSince = null;
      return null;
    }
    const c = FACE_CONFIG;
    const n = this.neutral;
    const yaw = raw.yaw - n.yaw;
    const pitch = raw.pitch - n.pitch;
    const roll = raw.roll - n.roll;
    const gazeX = raw.gazeX - n.gazeX;
    const gazeY = raw.gazeY - n.gazeY;

    const headDir = dominant(yaw, pitch, c.headYawDeg, c.headPitchDeg);
    const gazeDir = dominant(gazeX, gazeY, c.gazeX, c.gazeY);
    // A turned head decides; eyes only count while the head faces ahead.
    const looking = headDir !== 'CENTER' ? headDir : gazeDir;
    const away = looking !== 'CENTER';

    const gap = this.lastT > 0 ? tMs - this.lastT : 0;
    this.frames.push({ t: tMs, dt: gap > 0 && gap <= c.maxFrameGapMs ? gap : 0, away });
    this.lastT = tMs;
    this.awaySince = away ? (this.awaySince ?? tMs) : null;

    // Head nod: a short drop below the neutral pitch that comes back up.
    if (pitch < -c.nodDeg) {
      this.nodSince ??= tMs;
    } else if (this.nodSince !== null) {
      const held = tMs - this.nodSince;
      if (held >= c.nodMinMs && held <= c.nodMaxMs) this.nods.push(tMs);
      this.nodSince = null;
    }

    // Yawn: mouth wide open for long enough, counted once per opening.
    if (raw.mouthOpen > c.yawnOpen) {
      this.yawnSince ??= tMs;
      if (!this.yawnCounted && tMs - this.yawnSince >= c.yawnMs) {
        this.yawnTimes.push(tMs);
        this.yawnCounted = true;
      }
    } else {
      this.yawnSince = null;
      this.yawnCounted = false;
    }

    const cutoff = tMs - c.windowMs;
    while (this.frames.length && this.frames[0].t < cutoff) this.frames.shift();
    while (this.nods.length && this.nods[0] < cutoff) this.nods.shift();
    while (this.yawnTimes.length && this.yawnTimes[0] < cutoff) this.yawnTimes.shift();

    let total = 0;
    let awayTime = 0;
    for (const f of this.frames) {
      total += f.dt;
      if (f.away) awayTime += f.dt;
    }

    return {
      yaw,
      pitch,
      roll,
      gazeX,
      gazeY,
      mouthOpen: raw.mouthOpen,
      headDir,
      gazeDir,
      looking,
      awayNowS: this.awaySince === null ? 0 : (tMs - this.awaySince) / 1000,
      awayFrac: total > 0 ? awayTime / total : 0,
      headNods: this.nods.length,
      yawns: this.yawnTimes.length,
    };
  }
}

/** Median neutral pose from samples taken while the driver looked straight ahead. */
export function neutralFrom(samples: FaceRaw[]): Neutral {
  if (samples.length === 0) return { ...NO_NEUTRAL };
  const med = (pick: (s: FaceRaw) => number) => {
    const v = samples.map(pick).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  return {
    yaw: med((s) => s.yaw),
    pitch: med((s) => s.pitch),
    roll: med((s) => s.roll),
    gazeX: med((s) => s.gazeX),
    gazeY: med((s) => s.gazeY),
  };
}
