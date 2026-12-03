/** 4th-order Butterworth bandpass (causal, biquad cascade).
 *  Returns filter state for use with filterSample(). */
export interface BiquadState {
  b: number[];
  a: number[];
  x: number[];
  y: number[];
}

/** Butterworth bandpass approximation using bilinear transform.
 *  For 100 Hz sampling, 0.5-5 Hz passband (HR). */
export function makePPGBandpass(fs = 100): BiquadState[] {
  // Simple 2nd-order bandpass via two biquads
  // Using pre-computed coefficients for fs=100, fl=0.5, fh=5
  // These are approximations; replace with scipy.signal in production
  const Q = 0.7071;
  const w0l = 2 * Math.PI * 0.5 / fs;
  const w0h = 2 * Math.PI * 5 / fs;
  
  function lpBiquad(f: number): BiquadState {
    const w0 = 2 * Math.PI * f / fs;
    const cosw = Math.cos(w0);
    const sinw = Math.sin(w0);
    const alpha = sinw / (2 * Q);
    const b0 = (1 - cosw) / 2, b1 = 1 - cosw, b2 = (1 - cosw) / 2;
    const a0 = 1 + alpha, a1 = -2 * cosw, a2 = 1 - alpha;
    return { b: [b0/a0,b1/a0,b2/a0], a: [1,a1/a0,a2/a0], x:[0,0], y:[0,0] };
  }
  function hpBiquad(f: number): BiquadState {
    const w0 = 2 * Math.PI * f / fs;
    const cosw = Math.cos(w0);
    const sinw = Math.sin(w0);
    const alpha = sinw / (2 * Q);
    const b0 = (1 + cosw) / 2, b1 = -(1 + cosw), b2 = (1 + cosw) / 2;
    const a0 = 1 + alpha, a1 = -2 * cosw, a2 = 1 - alpha;
    return { b: [b0/a0,b1/a0,b2/a0], a: [1,a1/a0,a2/a0], x:[0,0], y:[0,0] };
  }
  return [hpBiquad(0.5), lpBiquad(5)];
}

export function filterSample(state: BiquadState, x: number): number {
  const y = state.b[0]*x + state.b[1]*state.x[0] + state.b[2]*state.x[1]
            - state.a[1]*state.y[0] - state.a[2]*state.y[1];
  state.x[1] = state.x[0]; state.x[0] = x;
  state.y[1] = state.y[0]; state.y[0] = y;
  return y;
}

export function applyFilter(states: BiquadState[], x: number): number {
  let v = x;
  for (const s of states) v = filterSample(s, v);
  return v;
}

/** Low-pass for GSR tonic (0.05 Hz at ~100 Hz sample rate) */
export function makeGSRLowpass(fs = 100): BiquadState {
  const f = 0.05;
  const w0 = 2 * Math.PI * f / fs;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * 0.7071);
  const b0 = (1 - cosw) / 2, b1 = 1 - cosw, b2 = (1 - cosw) / 2;
  const a0 = 1 + alpha, a1 = -2 * cosw, a2 = 1 - alpha;
  return { b:[b0/a0,b1/a0,b2/a0], a:[1,a1/a0,a2/a0], x:[0,0], y:[0,0] };
}

/** Adaptive peak detection for PPG IBI extraction */
export function detectPeaks(signal: number[], minDist = 30): number[] {
  const peaks: number[] = [];
  let threshold = 0;
  for (const v of signal) threshold += v;
  threshold /= signal.length;

  for (let i = 2; i < signal.length - 2; i++) {
    if (
      signal[i] > threshold &&
      signal[i] > signal[i-1] && signal[i] > signal[i-2] &&
      signal[i] > signal[i+1] && signal[i] > signal[i+2]
    ) {
      if (peaks.length === 0 || i - peaks[peaks.length - 1] >= minDist) {
        peaks.push(i);
      }
    }
  }
  return peaks;
}

/** Compute RMSSD, SDNN, pNN50 from IBI series (ms) */
export function computeHRV(ibis: number[]): { rmssd: number; sdnn: number; pnn50: number; meanHR: number } {
  if (ibis.length < 2) return { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 0 };
  
  const n = ibis.length;
  const mean = ibis.reduce((a, b) => a + b, 0) / n;
  const sdnn = Math.sqrt(ibis.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  
  let ssq = 0, nn50 = 0;
  for (let i = 1; i < n; i++) {
    const diff = ibis[i] - ibis[i - 1];
    ssq += diff * diff;
    if (Math.abs(diff) > 50) nn50++;
  }
  const rmssd = Math.sqrt(ssq / (n - 1));
  const pnn50 = (nn50 / (n - 1)) * 100;
  const meanHR = 60000 / mean;
  
  return { rmssd, sdnn, pnn50, meanHR };
}

/** Reject IBI outliers (>20% jump from previous) */
export function rejectIBIOutliers(ibis: number[]): number[] {
  if (ibis.length < 2) return ibis;
  const out = [ibis[0]];
  for (let i = 1; i < ibis.length; i++) {
    const pct = Math.abs(ibis[i] - out[out.length - 1]) / out[out.length - 1];
    if (pct <= 0.2) out.push(ibis[i]);
  }
  return out;
}

/**
 * Incremental inter-beat-interval collector. Feed it the global sample indices
 * of detected peaks (re-detections of earlier peaks are fine): every beat
 * interval is consumed exactly once.
 */
export class BeatTracker {
  private lastPeak = -1;
  private rejected = 0;
  readonly ibis: number[] = [];

  constructor(
    private fs = 100,
    private minPeakDistance = 30,
    private maxIbis = 200
  ) {}

  /**
   * Returns the number of new intervals accepted. With `expectedIbiMs` (from
   * estimatePulsePeriod), intervals more than 35 % away from it are dropped,
   * which removes double-counted (dicrotic) and missed beats.
   */
  addPeaks(globalPeaks: number[], expectedIbiMs?: number): number {
    let accepted = 0;
    for (const peak of globalPeaks) {
      if (this.lastPeak >= 0 && peak - this.lastPeak < this.minPeakDistance) continue;
      if (this.lastPeak >= 0) {
        const ibi = ((peak - this.lastPeak) * 1000) / this.fs;
        const fitsRhythm = expectedIbiMs === undefined || Math.abs(ibi - expectedIbiMs) / expectedIbiMs <= 0.35;
        if (ibi <= 2000 && ibi >= 300 && fitsRhythm) {
          const recent = this.ibis.slice(-5).sort((a, b) => a - b);
          const ref = recent.length >= 3 ? recent[recent.length >> 1] : null;
          // Reject jumps over 20 %, but resynchronise if the rhythm really changed.
          if (ref === null || Math.abs(ibi - ref) / ref <= 0.2 || this.rejected >= 3) {
            this.ibis.push(ibi);
            if (this.ibis.length > this.maxIbis) this.ibis.shift();
            this.rejected = 0;
            accepted++;
          } else {
            this.rejected++;
          }
        }
      }
      this.lastPeak = peak;
    }
    return accepted;
  }
}

/**
 * Dominant pulse period from the autocorrelation of a band-passed PPG window.
 * Picks the shortest lag whose correlation is close to the best one, so the
 * dicrotic notch (half period) and multiples of the period are not chosen.
 * Returns null when the signal is not periodic enough to trust (no finger,
 * motion, poor contact).
 */
export function estimatePulsePeriod(
  signal: ArrayLike<number>,
  fs = 100,
  minBpm = 40,
  maxBpm = 180
): { periodSamples: number; bpm: number; quality: number } | null {
  const n = signal.length;
  const minLag = Math.floor((60 * fs) / maxBpm);
  const maxLag = Math.ceil((60 * fs) / minBpm);
  if (n < maxLag * 2) return null;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i];
  mean /= n;
  const x = new Float64Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] = signal[i] - mean;
    energy += x[i] * x[i];
  }
  if (energy <= 0) return null;
  const r = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += x[i] * x[i + lag];
    r[lag] = (sum / energy) * (n / (n - lag));
  }
  const peaks: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1]) peaks.push(lag);
  }
  if (peaks.length === 0) return null;
  const best = Math.max(...peaks.map((l) => r[l]));
  if (best < 0.35) return null;
  const lag = peaks.find((l) => r[l] >= 0.85 * best)!;
  return { periodSamples: lag, bpm: (60 * fs) / lag, quality: best };
}

/**
 * Beat peaks given the pulse period: local maxima above a small amplitude
 * threshold, keeping only the larger of two candidates closer than 60 % of a
 * period (that removes the dicrotic-notch bump).
 */
export function detectBeats(signal: ArrayLike<number>, periodSamples: number): number[] {
  const n = signal.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (signal[i] - mean) ** 2;
  const threshold = mean + 0.2 * Math.sqrt(variance / Math.max(1, n));
  const refractory = Math.max(20, Math.round(0.6 * periodSamples));
  const beats: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    const v = signal[i];
    if (v <= threshold || v <= signal[i - 1] || v < signal[i + 1] || v <= signal[i - 2] || v < signal[i + 2]) continue;
    const last = beats[beats.length - 1];
    if (last !== undefined && i - last < refractory) {
      if (v > signal[last]) beats[beats.length - 1] = i;
    } else {
      beats.push(i);
    }
  }
  return beats;
}

/** Convert GSR mV (0.1 mV units) to µS using calibration stub */
export function mvToMicroSiemens(raw: number, calA = 1.0, calB = 0.0): number {
  // raw is in 0.1 mV units, so voltage_v = raw / 10000
  // Stub: linear µS = calA * voltage_mV + calB
  // Real calibration: fit with known resistors and update calA, calB in settings
  const mv = raw / 10; // convert 0.1mV units to mV
  return Math.max(0, calA * mv + calB);
}

/** Convert FSR voltage (0.1 mV units) to Newtons via calibration */
export function fsrToNewtons(raw: number, calTable: Array<[number, number]>): number {
  const v = raw / 10000; // convert to Volts
  if (calTable.length < 2) return v * 100; // fallback linear
  // Linear interpolation through calibration table [V, N]
  const sorted = [...calTable].sort((a, b) => a[0] - b[0]);
  if (v <= sorted[0][0]) return sorted[0][1];
  if (v >= sorted[sorted.length - 1][0]) return sorted[sorted.length - 1][1];
  for (let i = 1; i < sorted.length; i++) {
    if (v <= sorted[i][0]) {
      const t = (v - sorted[i-1][0]) / (sorted[i][0] - sorted[i-1][0]);
      return sorted[i-1][1] + t * (sorted[i][1] - sorted[i-1][1]);
    }
  }
  return 0;
}

/** Heuristic fatigue index (0-100). Replace with ML model output. */
export interface FatigueWeights {
  hrDrop: number;
  hrv: number;
  grip: number;
  handsOff: number;
  scl: number;
}

export function computeFatigueHeuristic(
  hrNorm: number,       // 0-1 (1 = alert HR)
  hrvNorm: number,      // 0-1 (1 = alert HRV)
  gripNorm: number,     // 0-1
  handsOffFrac: number, // 0-1
  sclNorm: number,      // 0-1
  weights: FatigueWeights = { hrDrop: 0.15, hrv: 0.35, grip: 0.2, handsOff: 0.2, scl: 0.1 }
): number {
  const fatigue =
    (1 - hrNorm) * weights.hrDrop +
    (1 - hrvNorm) * weights.hrv +
    (1 - gripNorm) * weights.grip +
    handsOffFrac * weights.handsOff +
    (1 - sclNorm) * weights.scl;
  return Math.min(100, Math.max(0, fatigue * 100));
}

export function fatigueLabel(index: number): 'ALERT' | 'MILD_FATIGUE' | 'DROWSY' | 'CRITICAL' {
  if (index < 25) return 'ALERT';
  if (index < 50) return 'MILD_FATIGUE';
  if (index < 75) return 'DROWSY';
  return 'CRITICAL';
}
