import type { AnyPacket, PhysPacket, FsrPacket } from '@/types/packets';

export function parseLine(line: string): AnyPacket | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as AnyPacket;
  } catch {
    return null;
  }
}

export interface LossTracker {
  lastSeq: number;
  gaps: number;
  total: number;
}

export function createLossTracker(): LossTracker {
  return { lastSeq: -1, gaps: 0, total: 0 };
}

export function checkSeqGap(tracker: LossTracker, seq: number): number {
  tracker.total++;
  if (tracker.lastSeq === -1) {
    tracker.lastSeq = seq;
    return 0;
  }
  const expected = tracker.lastSeq + 1;
  const gap = seq - expected;
  if (gap > 0) tracker.gaps += gap;
  tracker.lastSeq = seq;
  return gap;
}

export function lossPercent(tracker: LossTracker): number {
  const total = tracker.total + tracker.gaps;
  return total === 0 ? 0 : (tracker.gaps / total) * 100;
}

/** Reconstruct per-sample timestamps from packet anchor ts */
export function interpolateTimestamps(
  i0: number,
  ts_us: number,
  count: number,
  rateHz: number
): number[] {
  const stepUs = 1_000_000 / rateHz;
  return Array.from({ length: count }, (_, i) => ts_us + (i - (count - 1)) * stepUs);
}
