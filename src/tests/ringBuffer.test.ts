import { describe, it, expect } from 'vitest';
import { RingBuffer, TimestampedRing } from '../lib/ringBuffer';

describe('RingBuffer', () => {
  it('starts empty', () => {
    const r = new RingBuffer(10);
    expect(r.length).toBe(0);
  });

  it('pushes values', () => {
    const r = new RingBuffer(10);
    r.push(1); r.push(2); r.push(3);
    expect(r.length).toBe(3);
  });

  it('wraps around at capacity', () => {
    const r = new RingBuffer(3);
    r.push(1); r.push(2); r.push(3); r.push(4); // wraps: now [4,2,3] logically [2,3,4]
    expect(r.length).toBe(3);
    const last = r.last(3);
    expect(Array.from(last)).toEqual([2, 3, 4]);
  });

  it('last(n) returns chronological order', () => {
    const r = new RingBuffer(100);
    for (let i = 0; i < 10; i++) r.push(i);
    const last5 = r.last(5);
    expect(Array.from(last5)).toEqual([5, 6, 7, 8, 9]);
  });

  it('last(n > length) returns all', () => {
    const r = new RingBuffer(100);
    r.push(10); r.push(20);
    const all = r.last(50);
    expect(all.length).toBe(2);
    expect(Array.from(all)).toEqual([10, 20]);
  });

  it('pushMany works', () => {
    const r = new RingBuffer(100);
    r.pushMany([1, 2, 3, 4, 5]);
    expect(r.length).toBe(5);
    expect(Array.from(r.last(5))).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('TimestampedRing', () => {
  it('pushes ts and val together', () => {
    const r = new TimestampedRing(10);
    r.push(1000, 42);
    r.push(2000, 84);
    expect(r.length).toBe(2);
    const { ts, val } = r.last(2);
    expect(Array.from(ts)).toEqual([1000, 2000]);
    expect(Array.from(val)).toEqual([42, 84]);
  });

  it('pushMany matches lengths', () => {
    const r = new TimestampedRing(100);
    r.pushMany([1, 2, 3], [10, 20, 30]);
    const { ts, val } = r.last(3);
    expect(ts.length).toBe(3);
    expect(val.length).toBe(3);
  });
});
