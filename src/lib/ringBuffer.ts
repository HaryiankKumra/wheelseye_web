export class RingBuffer {
  private buf: Float64Array;
  private writeIdx = 0;
  private _length = 0;
  readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.buf = new Float64Array(capacity);
  }

  push(value: number): void {
    this.buf[this.writeIdx % this.capacity] = value;
    this.writeIdx++;
    if (this._length < this.capacity) this._length++;
  }

  pushMany(values: number[]): void {
    for (const v of values) this.push(v);
  }

  /** Returns last `n` samples in chronological order */
  last(n: number): Float64Array {
    const count = Math.min(n, this._length);
    const out = new Float64Array(count);
    const start = this.writeIdx - count;
    for (let i = 0; i < count; i++) {
      out[i] = this.buf[(start + i + this.capacity) % this.capacity];
    }
    return out;
  }

  get length() { return this._length; }
  get head() { return this.writeIdx; }
}

export class TimestampedRing {
  ts: RingBuffer;
  val: RingBuffer;
  constructor(capacity: number) {
    this.ts = new RingBuffer(capacity);
    this.val = new RingBuffer(capacity);
  }
  push(ts: number, val: number) {
    this.ts.push(ts);
    this.val.push(val);
  }
  pushMany(timestamps: number[], values: number[]) {
    for (let i = 0; i < timestamps.length; i++) {
      this.ts.push(timestamps[i]);
      this.val.push(values[i]);
    }
  }
  last(n: number): { ts: Float64Array; val: Float64Array } {
    return { ts: this.ts.last(n), val: this.val.last(n) };
  }
  get length() { return this.ts.length; }
}
