import { describe, it, expect } from 'vitest';
import { EyeTracker, EYE_CONFIG, eyeAspectRatio, earFromLandmarks, LEFT_EYE_IDX, RIGHT_EYE_IDX, type EyeEvent } from '@/lib/eye';
import { BeatTracker } from '@/lib/dsp';

const OPEN = 0.3;
const CLOSED = 0.06;
const FRAME = 33;

/** Feed a constant EAR for `ms`; returns the new clock and any events. */
function feed(t: EyeTracker, ear: number | null, from: number, ms: number) {
  const events: EyeEvent[] = [];
  let now = from;
  for (; now < from + ms; now += FRAME) {
    const e = t.update(ear, now);
    if (e) events.push(e);
  }
  return { now, events };
}

function calibrated() {
  const t = new EyeTracker();
  t.startCalibration(0);
  let { now } = feed(t, OPEN, 0, EYE_CONFIG.calibOpenMs + 100);
  ({ now } = feed(t, CLOSED, now, EYE_CONFIG.calibSettleMs + EYE_CONFIG.calibClosedMs + 100));
  return { t, now };
}

describe('eye aspect ratio', () => {
  it('is height over width', () => {
    const p = [
      { x: 0, y: 0 }, { x: 1, y: -0.5 }, { x: 3, y: -0.5 },
      { x: 4, y: 0 }, { x: 3, y: 0.5 }, { x: 1, y: 0.5 },
    ];
    expect(eyeAspectRatio(p)).toBeCloseTo(0.25);
  });

  it('corrects for non-square frames', () => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
    for (const idx of [LEFT_EYE_IDX, RIGHT_EYE_IDX]) {
      const pts = [[100, 100], [110, 95], [130, 95], [140, 100], [130, 105], [110, 105]];
      idx.forEach((i, k) => (lm[i] = { x: pts[k][0] / 640, y: pts[k][1] / 480 }));
    }
    expect(earFromLandmarks(lm, 640, 480)!.mean).toBeCloseTo(0.25);
    expect(earFromLandmarks(lm.slice(0, 10), 640, 480)).toBeNull();
  });
});

describe('EyeTracker', () => {
  it('calibrates open then closed', () => {
    const { t } = calibrated();
    expect(t.calibration.phase).toBe('done');
    expect(t.calibration.earOpen).toBeCloseTo(OPEN);
    expect(t.calibration.earClosed).toBeCloseTo(CLOSED);
  });

  it('fails calibration when eyes never close', () => {
    const t = new EyeTracker();
    t.startCalibration(0);
    const { now } = feed(t, OPEN, 0, EYE_CONFIG.calibOpenMs + 100);
    feed(t, OPEN, now, 5000);
    expect(t.calibration.phase).toBe('error');
  });

  it('fails calibration without a face', () => {
    const t = new EyeTracker();
    t.startCalibration(0);
    feed(t, null, 0, EYE_CONFIG.calibOpenMs + 100);
    expect(t.calibration.phase).toBe('error');
  });

  it('counts blinks and reports openness and blink rate', () => {
    let { t, now } = calibrated();
    const events: EyeEvent[] = [];
    for (let i = 0; i < 5; i++) {
      ({ now } = feed(t, OPEN, now, 3800));
      const r = feed(t, CLOSED, now, 165);
      now = r.now;
      const r2 = feed(t, OPEN, now, 33);
      now = r2.now;
      events.push(...r.events, ...r2.events);
    }
    expect(events.map((e) => e.type)).toEqual(Array(5).fill('blink'));
    expect(t.features.openness).toBeCloseTo(1);
    expect(t.features.blinkRate).toBeGreaterThan(13);
    expect(t.features.blinkRate).toBeLessThan(17);
    expect(t.features.meanClosureMs).toBeGreaterThan(150);
    expect(t.features.meanClosureMs).toBeLessThan(250);
  });

  it('flags long closures and raises PERCLOS', () => {
    let { t, now } = calibrated();
    ({ now } = feed(t, OPEN, now, 10_000));
    ({ now } = feed(t, CLOSED, now, 2000));
    expect(t.features.closedNowMs).toBeGreaterThan(1900);
    const { events } = feed(t, OPEN, now, 100);
    expect(events[0].type).toBe('long_closure');
    expect(t.features.longClosures).toBe(1);
    expect(t.features.perclos).toBeCloseTo(2 / 12, 1);
  });

  it('does not invent a closure when the face is lost', () => {
    let { t, now } = calibrated();
    ({ now } = feed(t, OPEN, now, 2000));
    ({ now } = feed(t, CLOSED, now, 200));
    ({ now } = feed(t, null, now, 5000));
    const { events } = feed(t, OPEN, now, 200);
    expect(events).toEqual([]);
    expect(t.features.totalBlinks).toBe(0);
  });

  it('drops events older than the window', () => {
    let { t, now } = calibrated();
    ({ now } = feed(t, CLOSED, now, 1000));
    ({ now } = feed(t, OPEN, now, EYE_CONFIG.windowMs + 2000));
    expect(t.features.longClosures).toBe(0);
    expect(t.features.perclos).toBe(0);
  });
});

describe('BeatTracker', () => {
  it('consumes each beat interval once when peaks are re-detected', () => {
    const b = new BeatTracker(100);
    expect(b.addPeaks([0, 80, 160])).toBe(2);
    expect(b.addPeaks([0, 80, 160])).toBe(0);
    expect(b.addPeaks([80, 160, 241])).toBe(1);
    expect(b.ibis).toEqual([800, 800, 810]);
  });

  it('rejects a single outlier but follows a sustained rhythm change', () => {
    const b = new BeatTracker(100);
    b.addPeaks([0, 80, 160, 240, 320]);
    expect(b.addPeaks([440])).toBe(0);
    b.addPeaks([560, 680, 800]);
    expect(b.ibis[b.ibis.length - 1]).toBe(1200);
  });
});
