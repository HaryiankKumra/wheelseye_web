import { describe, it, expect } from 'vitest';
import { FaceTracker, headPose, gaze, neutralFrom, type FaceRaw } from '@/lib/face';

const ahead: FaceRaw = { yaw: 0, pitch: 0, roll: 0, gazeX: 0, gazeY: 0, mouthOpen: 0 };

function feed(t: FaceTracker, raw: Partial<FaceRaw>, from: number, ms: number) {
  let now = from;
  let last = null as ReturnType<FaceTracker['update']>;
  for (; now < from + ms; now += 33) last = t.update({ ...ahead, ...raw }, now);
  return { now, f: last! };
}

/** Column-major rotation about the vertical (y) then horizontal axis. */
function matrix(yawDeg: number, pitchDeg: number) {
  const y = (yawDeg * Math.PI) / 180;
  const p = (pitchDeg * Math.PI) / 180;
  const m = new Array(16).fill(0);
  [m[0], m[1], m[2]] = [Math.cos(y), 0, -Math.sin(y)];
  [m[8], m[9], m[10]] = [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)];
  return m;
}

describe('head pose and gaze', () => {
  it('recovers yaw and pitch from the transformation matrix', () => {
    const pose = headPose(matrix(30, -10));
    expect(pose.yaw).toBeCloseTo(30);
    expect(pose.pitch).toBeCloseTo(-10);
  });

  it('reads iris moving to image right as the driver looking left', () => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
    lm[33].x = 0.3; lm[133].x = 0.4; lm[468].x = 0.38;
    lm[362].x = 0.6; lm[263].x = 0.7; lm[473].x = 0.68;
    expect(gaze(lm, {}).gazeX).toBeCloseTo(0.6);
    expect(gaze(lm, { eyeLookUpLeft: 0.8, eyeLookUpRight: 0.8 }).gazeY).toBeCloseTo(0.8);
  });
});

describe('FaceTracker', () => {
  it('names left, right, up and down', () => {
    const t = new FaceTracker();
    expect(t.update(ahead, 0)!.looking).toBe('CENTER');
    expect(t.update({ ...ahead, yaw: 30 }, 33)!.looking).toBe('LEFT');
    expect(t.update({ ...ahead, yaw: -30 }, 66)!.looking).toBe('RIGHT');
    expect(t.update({ ...ahead, pitch: 25 }, 99)!.looking).toBe('UP');
    expect(t.update({ ...ahead, pitch: -25 }, 132)!.looking).toBe('DOWN');
    expect(t.update({ ...ahead, gazeX: -0.4 }, 165)!.looking).toBe('RIGHT');
  });

  it('measures relative to the calibrated neutral pose', () => {
    const t = new FaceTracker();
    t.neutral = neutralFrom([{ ...ahead, yaw: 25 }]);
    expect(t.update({ ...ahead, yaw: 25 }, 0)!.looking).toBe('CENTER');
  });

  it('accumulates time looking away', () => {
    const t = new FaceTracker();
    const a = feed(t, {}, 0, 3000);
    const b = feed(t, { yaw: 40 }, a.now, 1000);
    expect(b.f.awayNowS).toBeCloseTo(1, 1);
    expect(b.f.awayFrac).toBeCloseTo(0.25, 1);
  });

  it('counts a yawn once and a head nod on recovery', () => {
    const t = new FaceTracker();
    const a = feed(t, { mouthOpen: 0.8 }, 0, 4000);
    expect(a.f.yawns).toBe(1);
    const b = feed(t, { pitch: -25 }, a.now, 800);
    expect(feed(t, {}, b.now, 200).f.headNods).toBe(1);
  });
});
