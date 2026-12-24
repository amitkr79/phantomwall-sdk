import { describe, it, expect } from 'vitest';
import { RingBuffer } from './ring-buffer';

describe('RingBuffer', () => {
  it('throws on capacity < 1', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(-5)).toThrow(RangeError);
  });

  it('reports size, capacity, and isFull correctly', () => {
    const buf = new RingBuffer<number>(3);
    expect(buf.size).toBe(0);
    expect(buf.capacity).toBe(3);
    expect(buf.isFull).toBe(false);

    buf.push(1);
    expect(buf.size).toBe(1);
    expect(buf.isFull).toBe(false);

    buf.push(2);
    buf.push(3);
    expect(buf.size).toBe(3);
    expect(buf.isFull).toBe(true);
  });

  it('overwrites oldest items on overflow', () => {
    const buf = new RingBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.push(3);
    buf.push(4); // overwrites 1
    buf.push(5); // overwrites 2

    expect(buf.size).toBe(3);
    expect(buf.toArray()).toEqual([3, 4, 5]);
  });

  it('toArray returns items in insertion order before overflow', () => {
    const buf = new RingBuffer<string>(5);
    buf.push('a');
    buf.push('b');
    buf.push('c');
    expect(buf.toArray()).toEqual(['a', 'b', 'c']);
  });

  it('toArray returns empty array for empty buffer', () => {
    const buf = new RingBuffer<number>(3);
    expect(buf.toArray()).toEqual([]);
  });

  it('window(n) returns last n items', () => {
    const buf = new RingBuffer<number>(5);
    for (let i = 1; i <= 5; i++) buf.push(i);

    expect(buf.window(3)).toEqual([3, 4, 5]);
    expect(buf.window(1)).toEqual([5]);
    expect(buf.window(10)).toEqual([1, 2, 3, 4, 5]); // clamps to size
  });

  it('window works after overflow', () => {
    const buf = new RingBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.push(3);
    buf.push(4);
    buf.push(5);

    expect(buf.window(2)).toEqual([4, 5]);
    expect(buf.window(3)).toEqual([3, 4, 5]);
  });

  it('reduce accumulates over all items in order', () => {
    const buf = new RingBuffer<number>(4);
    buf.push(10);
    buf.push(20);
    buf.push(30);

    const sum = buf.reduce((acc, item) => acc + item, 0);
    expect(sum).toBe(60);
  });

  it('reduce works after overflow', () => {
    const buf = new RingBuffer<number>(2);
    buf.push(1);
    buf.push(2);
    buf.push(3); // overwrites 1

    const items = buf.reduce<number[]>((acc, item) => { acc.push(item); return acc; }, []);
    expect(items).toEqual([2, 3]);
  });

  it('reduce passes correct indices', () => {
    const buf = new RingBuffer<string>(3);
    buf.push('a');
    buf.push('b');

    const indices: number[] = [];
    buf.reduce((_, __, idx) => { indices.push(idx); return null; }, null);
    expect(indices).toEqual([0, 1]);
  });

  it('capacity 1 buffer works', () => {
    const buf = new RingBuffer<number>(1);
    buf.push(42);
    expect(buf.isFull).toBe(true);
    expect(buf.toArray()).toEqual([42]);
    buf.push(99);
    expect(buf.toArray()).toEqual([99]);
    expect(buf.size).toBe(1);
  });
});
