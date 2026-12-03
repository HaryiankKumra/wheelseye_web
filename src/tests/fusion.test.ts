import { describe, it, expect } from 'vitest';
import { buildPayload, hasAnyModality } from '@/lib/fusion';
import { TimestampedRing } from '@/lib/ringBuffer';
import type { EyeFeatures } from '@/lib/eye';

const NOW = 1_000_000;

const features: EyeFeatures = {
  faceDetected: true, calibrated: true, ear: 0.3, openness: 1, blinkRate: 14, meanClosureMs: 150,
  maxClosureMs: 200, longClosures: 0, perclos: 0.02, closedNowMs: 0, windowS: 30, totalBlinks: 7,
};

function state(over: Record<string, unknown> = {}) {
  const ring = () => new TimestampedRing(4000);
  return {
    connectionMode: 'disconnected' as const,
    hrv: { rmssd: 0, sdnn: 0, pnn50: 0, meanHR: 0, ts: 0 },
    skinTemp: 0,
    gsrTonicRing: ring(),
    fsrRings: [ring(), ring(), ring(), ring()] as [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing],
    fsrSpan: [300, 300, 300, 300] as [number, number, number, number],
    lastFsrPacketAt: 0,
    groundTruth: null,
    irRing: ring(),
    redRing: ring(),
    gsrRing: ring(),
    gsrPhasicRing: ring(),
    fsrRawRings: [ring(), ring(), ring(), ring()] as [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing],
    lastImuPacketAt: 0,
    imuPreviewRings: [ring(), ring(), ring(), ring(), ring(), ring()] as [TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing, TimestampedRing],
    imuCalibration: { status: 'uncalibrated' as const, startedAt: null, sampleCount: 0, gyroBias: [0, 0, 0] as [number, number, number], steeringAngle: 0, steeringRateDps: 0, steeringAxis: 2 as const, steeringSign: 1 as const, error: null },
    gameSteeringAngle: 0,
    recording: { active: false, id: '', name: '', startedAt: 0, rows: 0 },
    eye: { face: null, ears: { left: 0.3, right: 0.3 }, camera: 'on' as const, error: null, fps: 30, calibration: { phase: 'done' as const, progress: 1, earOpen: 0.3, earClosed: 0.05, error: null }, features },
    ...over,
  };
}

describe('buildPayload', () => {
  it('includes only sources that are really available', () => {
    const p = buildPayload(state(), 's', NOW);
    expect(p.eye?.blink_rate).toBe(14);
    expect(p.physio).toBeNull();
    expect(p.grip).toBeNull();
  });

  it('omits eye features without a face or enough history', () => {
    const noFace = state();
    noFace.eye = { ...noFace.eye, features: { ...features, faceDetected: false } };
    expect(hasAnyModality(buildPayload(noFace, 's', NOW))).toBe(false);
    const short = state();
    short.eye = { ...short.eye, features: { ...features, windowS: 3 } };
    expect(buildPayload(short, 's', NOW).eye).toBeNull();
  });

  it('drops stale heart data', () => {
    const hrv = { rmssd: 30, sdnn: 40, pnn50: 5, meanHR: 70, ts: NOW - 500 };
    expect(buildPayload(state({ connectionMode: 'serial', hrv }), 's', NOW).physio?.hr).toBe(70);
    expect(buildPayload(state({ connectionMode: 'serial', hrv }), 's', NOW + 10_000).physio).toBeNull();
  });

  it('measures grip level and hands-off time', () => {
    const s = state({ connectionMode: 'serial', lastFsrPacketAt: NOW });
    for (let i = 0; i < 2000; i++) s.fsrRings.forEach((r) => r.push(i, i < 1000 ? 200 : 0));
    const p = buildPayload(s, 's', NOW);
    expect(p.grip?.hands_off_frac).toBeCloseTo(0.5);
    expect(p.grip?.grip_mean_mv).toBeCloseTo(0);
  });
});

describe('recording', () => {
  it('marks windows only while recording and carries raw values', () => {
    expect(buildPayload(state(), 's', NOW).recording).toBeNull();
    const s = state({ recording: { active: true, id: 'r1', name: 'me', startedAt: NOW, rows: 0 }, groundTruth: 'drowsy' });
    const p = buildPayload(s, 's', NOW);
    expect(p.recording).toEqual({ id: 'r1', name: 'me' });
    expect(p.label).toBe('drowsy');
    expect(p.raw.ear).toBe(0.3);
    expect(p.raw.hr).toBeNull();
  });

  it('sends every raw column the server writes', async () => {
    const { readFileSync } = await import('node:fs');
    const server = readFileSync('model_server/server.py', 'utf8');
    const block = server.slice(server.indexOf('RAW_COLUMNS = ['), server.indexOf(']', server.indexOf('RAW_COLUMNS = [')));
    const columns = [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
    expect(Object.keys(buildPayload(state(), 's', NOW).raw).sort()).toEqual(columns.sort());
  });
});
