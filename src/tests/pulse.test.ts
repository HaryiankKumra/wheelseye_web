import { describe, it, expect } from 'vitest';
import { BeatTracker, applyFilter, computeHRV, detectBeats, estimatePulsePeriod, makePPGBandpass } from '@/lib/dsp';

/** PPG-like wave at `bpm`: systolic peak plus a dicrotic bump, raw MAX30102-style offset, noise. */
function ppg(bpm: number, seconds: number, seed = 1) {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
  const filter = makePPGBandpass(100);
  const out: number[] = [];
  for (let i = 0; i < seconds * 100; i++) {
    const phase = ((i / 100) * bpm) / 60 % 1;
    const wave = Math.exp(-((phase - 0.15) ** 2) / 0.004) + 0.6 * Math.exp(-((phase - 0.5) ** 2) / 0.006);
    out.push(applyFilter(filter, 120000 - 900 * wave + 60 * rand()));
  }
  return out.slice(300); // drop filter start-up
}

describe('pulse rate', () => {
  it.each([55, 72, 95, 130])('finds %i bpm despite the dicrotic bump', (bpm) => {
    const est = estimatePulsePeriod(ppg(bpm, 11).slice(-800), 100)!;
    expect(est.bpm).toBeGreaterThan(bpm * 0.93);
    expect(est.bpm).toBeLessThan(bpm * 1.07);
  });

  it('gives up on noise', () => {
    let s = 3;
    const noise = Array.from({ length: 800 }, () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5));
    expect(estimatePulsePeriod(noise, 100)).toBeNull();
  });

  it('turns beats into a sensible heart rate and HRV', () => {
    const signal = ppg(72, 40);
    const tracker = new BeatTracker(100);
    const est = estimatePulsePeriod(signal.slice(-800), 100)!;
    tracker.addPeaks(detectBeats(signal, est.periodSamples), est.periodSamples * 10);
    const hrv = computeHRV(tracker.ibis);
    expect(hrv.meanHR).toBeGreaterThan(69);
    expect(hrv.meanHR).toBeLessThan(75);
    expect(hrv.rmssd).toBeLessThan(40);
  });
});
