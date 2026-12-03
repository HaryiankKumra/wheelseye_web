import { describe, it, expect } from 'vitest';
import { parseLine, createLossTracker, checkSeqGap, lossPercent, interpolateTimestamps } from '../lib/parser';

describe('parseLine', () => {
  it('parses valid phys packet', () => {
    const line = JSON.stringify({ k: 'phys', seq: 1, ts: 1000, rx: 1001, rssi: -48, i0: 0, g0: 0, pd: 1, gd: 1, hr: 72, to: 33.4, ta: 29.8, ms: 1, vb: 3700, ir: [100000, 100100], red: [95000, 95100], gsr: [200, 201] });
    const pkt = parseLine(line);
    expect(pkt).not.toBeNull();
    expect(pkt?.k).toBe('phys');
  });

  it('returns null for empty string', () => {
    expect(parseLine('')).toBeNull();
  });

  it('returns null for whitespace-only', () => {
    expect(parseLine('   ')).toBeNull();
  });

  it('returns null for malformed JSON', () => {
    expect(parseLine('{k: boot')).toBeNull();
  });

  it('returns null for truncated JSON', () => {
    expect(parseLine('{"k":"phys","seq":1')).toBeNull();
  });

  it('parses boot packet', () => {
    const p = parseLine('{"k":"boot","mac":"AA:BB:CC:DD:EE:FF","fw":1,"ch":1}');
    expect(p?.k).toBe('boot');
  });

  it('parses fsr packet', () => {
    const p = parseLine('{"k":"fsr","seq":0,"ts":0,"rx":0,"rssi":-52,"i0":0,"d":0,"f":[[100,200,150,120]]}');
    expect(p?.k).toBe('fsr');
  });

  it('parses IMU packets with six raw axes', () => {
    const p = parseLine('{"k":"imu","seq":0,"ts":100000,"rx":100100,"rssi":-50,"i0":0,"d":0,"a":[[0,0,8192,0,0,65]]}');
    expect(p?.k).toBe('imu');
    if (p?.k === 'imu') {
      expect(p.a[0]).toEqual([0, 0, 8192, 0, 0, 65]);
    }
  });

  it('parses hb packet', () => {
    const p = parseLine('{"k":"hb","up":5000,"qdrop":0,"phys":{"n":50,"lost":0,"rssi":-48,"age":40},"fsr":{"n":50,"lost":1,"rssi":-52,"age":35},"imu":{"n":10,"lost":0,"rssi":-50,"age":30}}');
    expect(p?.k).toBe('hb');
  });
});

describe('loss tracker', () => {
  it('detects no loss with sequential packets', () => {
    const t = createLossTracker();
    checkSeqGap(t, 0);
    checkSeqGap(t, 1);
    checkSeqGap(t, 2);
    expect(t.gaps).toBe(0);
    expect(lossPercent(t)).toBe(0);
  });

  it('detects single-packet gap', () => {
    const t = createLossTracker();
    checkSeqGap(t, 0);
    const gap = checkSeqGap(t, 2); // skipped seq=1
    expect(gap).toBe(1);
    expect(t.gaps).toBe(1);
    expect(lossPercent(t)).toBeGreaterThan(0);
  });

  it('detects multi-packet gap', () => {
    const t = createLossTracker();
    checkSeqGap(t, 0);
    checkSeqGap(t, 10); // 9 lost
    expect(t.gaps).toBe(9);
  });

  it('handles first packet correctly', () => {
    const t = createLossTracker();
    const gap = checkSeqGap(t, 100); // first packet, any seq
    expect(gap).toBe(0);
  });
});

describe('interpolateTimestamps', () => {
  it('generates correct number of timestamps', () => {
    const ts = interpolateTimestamps(0, 1000000, 10, 100);
    expect(ts).toHaveLength(10);
  });

  it('last timestamp equals packet ts', () => {
    const ts = interpolateTimestamps(0, 1000000, 10, 100);
    expect(ts[ts.length - 1]).toBe(1000000);
  });

  it('spacing equals 1/fs in microseconds', () => {
    const ts = interpolateTimestamps(0, 1000000, 10, 100);
    const diffs = ts.slice(1).map((v, i) => v - ts[i]);
    for (const d of diffs) expect(d).toBeCloseTo(10000, 0); // 10000 µs = 10 ms = 100 Hz
  });
});
