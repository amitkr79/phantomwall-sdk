const WORKER_SOURCE = `
self.onmessage = function(e) {
  var intervals = e.data.intervals || [];
  if (intervals.length < 2) { self.postMessage({ id: e.data.id, entropy: 0 }); return; }
  var min = intervals[0], max = intervals[0];
  for (var i = 1; i < intervals.length; i++) {
    if (intervals[i] < min) min = intervals[i];
    if (intervals[i] > max) max = intervals[i];
  }
  var range = (max - min) || 1;
  var bins = [0,0,0,0,0,0,0,0,0,0];
  for (var j = 0; j < intervals.length; j++) {
    var b = Math.min(9, Math.floor(((intervals[j] - min) / range) * 10));
    bins[b]++;
  }
  var ent = 0;
  for (var k = 0; k < 10; k++) {
    if (bins[k] > 0) {
      var p = bins[k] / intervals.length;
      ent -= p * Math.log2(p);
    }
  }
  self.postMessage({ id: e.data.id, entropy: ent });
};`;

function computeEntropySync(intervals: number[]): number {
  if (intervals.length < 2) return 0;
  const min = Math.min(...intervals);
  const max = Math.max(...intervals);
  const range = max - min || 1;
  const bins = new Array<number>(10).fill(0);
  for (const v of intervals) {
    bins[Math.min(9, Math.floor(((v - min) / range) * 10))]!++;
  }
  let ent = 0;
  for (const c of bins) {
    if (c === 0) continue;
    const p = c / intervals.length;
    ent -= p * Math.log2(p);
  }
  return ent;
}

/**
 * Runs Shannon entropy computation inside a Web Worker when available,
 * gracefully falling back to the main thread under strict CSP or older browsers.
 */
export class EntropyWorkerBridge {
  private worker: Worker | null = null;
  private url: string | null = null;
  private seq = 0;
  private pending = new Map<number, (entropy: number) => void>();

  constructor() {
    try {
      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
        this.url = URL.createObjectURL(blob);
        this.worker = new Worker(this.url);
        this.worker.onmessage = (e: MessageEvent<{ id: number; entropy: number }>) => {
          const resolve = this.pending.get(e.data.id);
          if (resolve) {
            this.pending.delete(e.data.id);
            resolve(e.data.entropy);
          }
        };
        this.worker.onerror = () => {
          this.dispose();
        };
      }
    } catch {
      this.dispose();
    }
  }

  get isWorkerActive(): boolean {
    return this.worker !== null;
  }

  computeEntropy(intervals: number[]): Promise<number> {
    if (!this.worker) {
      return Promise.resolve(computeEntropySync(intervals));
    }
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, intervals });
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    if (this.url && typeof URL !== 'undefined') {
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
    this.pending.clear();
  }
}
