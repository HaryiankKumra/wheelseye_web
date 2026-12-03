import { describe, it, expect } from 'vitest';
import { computeHRV, rejectIBIOutliers, detectPeaks, mvToMicroSiemens, fsrToNewtons, fatigueLabel, computeFatigueHeuristic } from '../lib/dsp';

describe('computeHRV', () => {
  it('returns zeros for empty array', () => {
    const r = computeHRV([]);
    expect(r.rmssd).toBe(0);
    expect(r.sdnn).toBe(0);
  });

  it('returns zeros for single IBI', () => {
    const r = computeHRV([800]);
    expect(r.rmssd).toBe(0);
  });

  it('computes correct RMSSD for known IBIs', () => {
    // IBIs all equal 800 ms → all diffs = 0 → RMSSD = 0
    const r = computeHRV([800, 800, 800, 800]);
    expect(r.rmssd).toBeCloseTo(0, 1);
    expect(r.meanHR).toBeCloseTo(75, 0); // 60000/800 = 75 bpm
  });

  it('computes pNN50 = 100% when all diffs > 50ms', () => {
    // IBIs alternating 800, 900 → diffs = 100 ms, all > 50 ms
    const ibis = [800, 900, 800, 900, 800, 900];
    const r = computeHRV(ibis);
    expect(r.pnn50).toBeCloseTo(100, 0);
  });

  it('computes pNN50 = 0% when all diffs < 50ms', () => {
    const ibis = [800, 820, 810, 815, 808];
    const r = computeHRV(ibis);
    expect(r.pnn50).toBe(0);
  });
});

describe('rejectIBIOutliers', () => {
  it('passes clean IBIs', () => {
    const ibis = [800, 810, 795, 805];
    const clean = rejectIBIOutliers(ibis);
    expect(clean).toHaveLength(4);
  });

  it('rejects >20% jump', () => {
    // 800 → 1200: 50% jump, should be rejected
    const ibis = [800, 1200, 810];
    const clean = rejectIBIOutliers(ibis);
    expect(clean).not.toContain(1200);
  });

  it('keeps single element', () => {
    expect(rejectIBIOutliers([800])).toHaveLength(1);
  });
});

describe('detectPeaks', () => {
  it('finds peaks in a simple sine', () => {
    const signal = Array.from({ length: 200 }, (_, i) => Math.sin(i * Math.PI / 20) * 1000 + 1000);
    const peaks = detectPeaks(signal, 10);
    expect(peaks.length).toBeGreaterThan(0);
  });

  it('returns empty for flat signal', () => {
    const signal = new Array(100).fill(500);
    const peaks = detectPeaks(signal, 10);
    expect(peaks).toHaveLength(0);
  });
});

describe('mvToMicroSiemens', () => {
  it('converts correctly with default calibration', () => {
    const result = mvToMicroSiemens(1000, 1.0, 0); // 1000 × 0.1mV = 100 mV
    expect(result).toBeCloseTo(100, 1);
  });

  it('never returns negative', () => {
    expect(mvToMicroSiemens(-500)).toBeGreaterThanOrEqual(0);
  });
});

describe('fsrToNewtons', () => {
  it('interpolates correctly', () => {
    const cal: [number, number][] = [[0, 0], [1.0, 50], [2.0, 150]];
    const n = fsrToNewtons(10000, cal); // raw=10000 → 1.0 V
    expect(n).toBeCloseTo(50, 0);
  });

  it('clamps to min/max', () => {
    const cal: [number, number][] = [[0.5, 10], [1.5, 60]];
    expect(fsrToNewtons(0, cal)).toBeCloseTo(10, 0); // below min → min
    expect(fsrToNewtons(30000, cal)).toBeCloseTo(60, 0); // above max → max
  });
});

describe('fatigueLabel', () => {
  it('maps thresholds correctly', () => {
    expect(fatigueLabel(0)).toBe('ALERT');
    expect(fatigueLabel(24)).toBe('ALERT');
    expect(fatigueLabel(25)).toBe('MILD_FATIGUE');
    expect(fatigueLabel(49)).toBe('MILD_FATIGUE');
    expect(fatigueLabel(50)).toBe('DROWSY');
    expect(fatigueLabel(74)).toBe('DROWSY');
    expect(fatigueLabel(75)).toBe('CRITICAL');
    expect(fatigueLabel(100)).toBe('CRITICAL');
  });
});

describe('computeFatigueHeuristic', () => {
  it('returns 0 for fully alert state', () => {
    const idx = computeFatigueHeuristic(1, 1, 1, 0, 1);
    expect(idx).toBeCloseTo(0, 0);
  });

  it('returns near 100 for fully fatigued state', () => {
    const idx = computeFatigueHeuristic(0, 0, 0, 1, 0);
    expect(idx).toBeCloseTo(100, 0);
  });

  it('stays within 0–100', () => {
    for (let i = 0; i < 50; i++) {
      const idx = computeFatigueHeuristic(
        Math.random(), Math.random(), Math.random(), Math.random(), Math.random()
      );
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThanOrEqual(100);
    }
  });
});
