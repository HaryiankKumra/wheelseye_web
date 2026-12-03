import type { ImuAxes } from '@/types/packets';

export function convertRawImuAxes(raw: ImuAxes): ImuAxes {
  return [
    raw[0] / 8192,
    raw[1] / 8192,
    raw[2] / 8192,
    raw[3] / 65.5,
    raw[4] / 65.5,
    raw[5] / 65.5,
  ];
}

/**
 * Computes gravity-projected angle (degrees in [-180, 180]) in the plane
 * perpendicular to `steeringAxis` (0=X, 1=Y, 2=Z).
 * Returns null if gravity projection in that plane is too small (e.g. flat on table).
 */
export function computePlaneTiltDeg(
  axes: ImuAxes,
  steeringAxis: 0 | 1 | 2
): number | null {
  const [ax, ay, az] = axes;
  let u = 0;
  let v = 0;
  if (steeringAxis === 0) {
    u = ay;
    v = az;
  } else if (steeringAxis === 1) {
    u = ax;
    v = az;
  } else {
    u = ay;
    v = ax;
  }
  const mag = Math.hypot(u, v);
  if (mag < 0.25) return null;
  return (Math.atan2(u, v) * 180) / Math.PI;
}

export function wrapAngle180(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
}
