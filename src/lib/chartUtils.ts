import type uPlot from 'uplot';

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0, 212, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Creates a vertical linear gradient fill from topAlpha at plot top to transparent at plot bottom. */
export function makeGradientFill(hexColor: string, topAlpha = 0.24): uPlot.Series.Fill {
  return (u: uPlot) => {
    const { top, height } = u.bbox;
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) {
      return hexToRgba(hexColor, topAlpha * 0.5);
    }
    const grad = u.ctx.createLinearGradient(0, top, 0, top + height);
    grad.addColorStop(0, hexToRgba(hexColor, topAlpha));
    grad.addColorStop(0.75, hexToRgba(hexColor, topAlpha * 0.2));
    grad.addColorStop(1, hexToRgba(hexColor, 0.0));
    return grad;
  };
}

/** Converts microsecond timestamps into relative seconds ending at 0s (e.g. -30..0). */
export function toRelativeSeconds(tsUs: Float64Array): Float64Array {
  const len = tsUs.length;
  if (len === 0) return new Float64Array(0);
  const latest = tsUs[len - 1];
  const out = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (tsUs[i] - latest) / 1_000_000;
  }
  return out;
}

/** Uniformly strides arrays down to at most `maxPoints` for smooth 60fps canvas rendering. */
export function decimateAligned(
  x: Float64Array,
  ys: Float64Array[],
  maxPoints = 900
): [Float64Array, ...Float64Array[]] {
  const len = x.length;
  if (len <= maxPoints || maxPoints < 2) {
    return [x, ...ys];
  }
  const stride = Math.ceil(len / maxPoints);
  const outLen = Math.ceil(len / stride);
  const outX = new Float64Array(outLen);
  const outYs = ys.map(() => new Float64Array(outLen));
  for (let outIdx = 0, srcIdx = 0; srcIdx < len; outIdx++, srcIdx += stride) {
    outX[outIdx] = x[srcIdx];
    for (let s = 0; s < ys.length; s++) {
      outYs[s][outIdx] = ys[s][srcIdx];
    }
  }
  return [outX, ...outYs];
}

/** Formats relative seconds on the X-axis cleanly (-30s, -15s, 0s). */
export function formatRelativeSec(_u: uPlot, vals: number[]): string[] {
  return vals.map((v) => {
    if (v === null || !Number.isFinite(v)) return '';
    if (Math.abs(v) < 0.05) return '0s';
    return Math.abs(v) >= 10 ? `${v.toFixed(0)}s` : `${v.toFixed(1)}s`;
  });
}

/** Formats elapsed seconds starting from 0s (used in Analytics). */
export function formatElapsedSec(_u: uPlot, vals: number[]): string[] {
  return vals.map((v) => {
    if (v === null || !Number.isFinite(v)) return '';
    const sec = v / 1_000_000;
    return sec >= 10 ? `${sec.toFixed(0)}s` : `${sec.toFixed(1)}s`;
  });
}

/** Compact Y-axis number formatter so large PPG counts (e.g. 105k) do not clip. */
export function formatAxisNumber(_u: uPlot, vals: number[]): string[] {
  return vals.map((v) => {
    if (v === null || !Number.isFinite(v)) return '';
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (abs >= 10_000) return `${(v / 1_000).toFixed(0)}k`;
    if (abs >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
    if (abs >= 100) return v.toFixed(0);
    if (abs >= 10) return v.toFixed(1);
    return v.toFixed(2);
  });
}
