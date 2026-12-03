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
