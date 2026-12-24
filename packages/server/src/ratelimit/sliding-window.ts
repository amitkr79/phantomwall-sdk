interface BucketEntry {
  counts: number[];
  baseTime: number;
}

export class SlidingWindowLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly numBuckets: number;
  private readonly bucketMs: number;
  private readonly maxEntries: number;
  private readonly entries: Map<string, BucketEntry> = new Map();

  constructor(maxRequests: number, windowMs: number, numBuckets = 6, maxEntries = 50_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.numBuckets = numBuckets;
    this.bucketMs = Math.ceil(windowMs / numBuckets);
    this.maxEntries = maxEntries;
    this.startCleanup();
  }

  allow(key: string): boolean {
    const now = Date.now();
    const count = this.computeWeightedCount(key, now);

    if (count >= this.maxRequests) {
      return false;
    }

    const entry = this.getOrCreateEntry(key, now);
    const bucketIndex = this.currentBucketIndex(now, entry);
    entry.counts[bucketIndex]!++;
    return true;
  }

  remaining(key: string): number {
    const count = this.computeWeightedCount(key, Date.now());
    return Math.max(0, this.maxRequests - Math.floor(count));
  }

  getCount(key: string): number {
    return Math.floor(this.computeWeightedCount(key, Date.now()));
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }

  private getOrCreateEntry(key: string, now: number): BucketEntry {
    let entry = this.entries.get(key);
    if (entry) {
      this.advanceEntry(entry, now);
      // LRU promotion
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry;
    }

    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    entry = {
      counts: new Array(this.numBuckets).fill(0) as number[],
      baseTime: this.alignToBase(now),
    };
    this.entries.set(key, entry);
    return entry;
  }

  private alignToBase(now: number): number {
    return now - (now % this.bucketMs);
  }

  private advanceEntry(entry: BucketEntry, now: number): void {
    const elapsed = now - entry.baseTime;
    const bucketsElapsed = Math.floor(elapsed / this.bucketMs);

    if (bucketsElapsed <= 0) return;

    if (bucketsElapsed >= this.numBuckets) {
      entry.counts.fill(0);
      entry.baseTime = this.alignToBase(now);
      return;
    }

    for (let i = 0; i < bucketsElapsed; i++) {
      entry.counts[i % this.numBuckets] = 0;
    }

    // Rotate: shift buckets so the oldest expired ones are cleared
    const rotated = new Array(this.numBuckets).fill(0) as number[];
    for (let i = 0; i < this.numBuckets; i++) {
      const srcIdx = (i + bucketsElapsed) % this.numBuckets;
      rotated[i] = entry.counts[srcIdx]!;
    }
    entry.counts = rotated;
    entry.baseTime += bucketsElapsed * this.bucketMs;
  }

  private currentBucketIndex(now: number, entry: BucketEntry): number {
    const offset = now - entry.baseTime;
    return Math.min(Math.floor(offset / this.bucketMs), this.numBuckets - 1);
  }

  private computeWeightedCount(key: string, now: number): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;

    this.advanceEntry(entry, now);

    const currentIdx = this.currentBucketIndex(now, entry);

    // The oldest bucket (index 0) is only partially in the window once the
    // window is full (currentIdx === numBuckets - 1). Before that, every
    // recorded bucket lies completely inside the current window.
    const elapsedInCurrentBucket = (now - entry.baseTime) % this.bucketMs;
    const oldestBucketWeight =
      currentIdx === this.numBuckets - 1
        ? 1 - elapsedInCurrentBucket / this.bucketMs
        : 1;

    let count = 0;
    for (let i = 0; i <= currentIdx; i++) {
      const weight = i === 0 ? oldestBucketWeight : 1;
      count += entry.counts[i]! * weight;
    }

    return count;
  }

  private startCleanup(): void {
    const interval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.entries) {
        const age = now - entry.baseTime;
        if (age > this.windowMs + this.bucketMs) {
          this.entries.delete(key);
        }
      }
    }, this.windowMs);

    if (typeof interval === 'object' && 'unref' in interval) {
      interval.unref();
    }
  }
}
