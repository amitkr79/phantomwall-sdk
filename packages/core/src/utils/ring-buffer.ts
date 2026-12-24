export class RingBuffer<T> {
  private buffer: Array<T | undefined>;
  private head = 0;
  private count = 0;
  private readonly cap: number;

  constructor(capacity: number) {
    if (capacity < 1) throw new RangeError('RingBuffer capacity must be >= 1');
    this.cap = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.count;
  }

  get capacity(): number {
    return this.cap;
  }

  get isFull(): boolean {
    return this.count === this.cap;
  }

  push(item: T): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.cap;
    if (this.count < this.cap) this.count++;
  }

  toArray(): T[] {
    const result: T[] = [];
    const start = this.count < this.cap ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      result.push(this.buffer[(start + i) % this.cap] as T);
    }
    return result;
  }

  window(n: number): T[] {
    const len = Math.min(n, this.count);
    const result: T[] = [];
    const start = (this.head - len + this.cap) % this.cap;
    for (let i = 0; i < len; i++) {
      result.push(this.buffer[(start + i) % this.cap] as T);
    }
    return result;
  }

  reduce<U>(fn: (acc: U, item: T, index: number) => U, init: U): U {
    let acc = init;
    const start = this.count < this.cap ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      acc = fn(acc, this.buffer[(start + i) % this.cap] as T, i);
    }
    return acc;
  }
}
