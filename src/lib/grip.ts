/**
 * Windowed per-channel FSR grip normalization.
 * Compensates for different resting preload resistance (e.g. tape over sensors)
 * by subtracting each channel's resting baseline and normalizing against its own
 * dynamic span.
 */

export const DEFAULT_FSR_SPAN = 300; // 30 mV initial span in 0.1 mV units (auto-expands as user squeezes)

export function windowedMean(values: Float64Array, windowSize = 50): number {
  if (values.length === 0) return 0;
  const count = Math.min(values.length, windowSize);
  let sum = 0;
  for (let i = values.length - count; i < values.length; i++) {
    sum += values[i];
  }
  return sum / count;
}

export function normalizeChannelGrip(
  rawWindowMean: number,
  baseline: number,
  span: number
): { deltaRaw: number; deltaMv: number; percent: number } {
  const deltaRaw = Math.max(0, rawWindowMean - baseline);
  const safeSpan = Math.max(50, span);
  const percent = Math.min(100, (deltaRaw / safeSpan) * 100);
  return {
    deltaRaw,
    deltaMv: deltaRaw / 10,
    percent,
  };
}
