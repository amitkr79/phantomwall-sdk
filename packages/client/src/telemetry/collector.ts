import type { InteractionProof, ClickProofData } from '@phantomwall/core';

interface BatteryLike {
  level: number;
  charging: boolean;
  addEventListener?(event: string, listener: () => void): void;
  removeEventListener?(event: string, listener: () => void): void;
}

interface CollectorOptions {
  maxProofs: number;
  mouseThrottleMs: number;
  scrollThrottleMs: number;
  onProof?: (proof: InteractionProof) => void;
}

// Mouse: max 20/sec (50ms), Scroll: max 10/sec (100ms), Focus: every event
const DEFAULTS: CollectorOptions = {
  maxProofs: 300,
  mouseThrottleMs: 50,
  scrollThrottleMs: 100,
};

export class BehaviorCollector {
  private proofs: InteractionProof[] = [];
  private active = false;
  private paused = false;
  private throttleScale = 1;
  private opts: CollectorOptions;
  private lastMouse = 0;
  private lastScroll = 0;
  private moveTimestamps: number[] = [];
  private lastPointerDownAt = -1;
  private lastMouseDownAt = -1;
  private lastPointerType = '';
  private cleanup: Array<() => void> = [];

  constructor(opts: Partial<CollectorOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.monitorBattery();

    const recordMove = (clientX: number, clientY: number): void => {
      const now = performance.now();
      this.moveTimestamps.push(now);
      const cutoff = now - 1500;
      while (this.moveTimestamps.length > 0 && this.moveTimestamps[0]! < cutoff) {
        this.moveTimestamps.shift();
      }
      if (now - this.lastMouse < this.opts.mouseThrottleMs * this.throttleScale) return;
      this.lastMouse = now;
      this.push('mouse', { x: clientX, y: clientY });
    };

    this.listen('mousemove', (e: MouseEvent) => recordMove(e.clientX, e.clientY));
    this.listen('pointermove', (e: PointerEvent) => {
      if (e.pointerType) this.lastPointerType = e.pointerType;
      recordMove(e.clientX, e.clientY);
    });

    this.listen('pointerdown', (e: PointerEvent) => {
      this.lastPointerDownAt = performance.now();
      if (e.pointerType) this.lastPointerType = e.pointerType;
    }, true);

    this.listen('mousedown', () => {
      this.lastMouseDownAt = performance.now();
    }, true);

    this.listen('click', (e: MouseEvent) => {
      const now = performance.now();
      const cutoff = now - 1500;
      while (this.moveTimestamps.length > 0 && this.moveTimestamps[0]! < cutoff) {
        this.moveTimestamps.shift();
      }

      const target = e.target instanceof Element ? e.target : null;
      let centerOffsetPx = -1;
      if (target) {
        const rect = target.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          centerOffsetPx = Number(Math.hypot(e.clientX - cx, e.clientY - cy).toFixed(2));
        }
      }

      const hadPointerDown = this.lastPointerDownAt > 0 && now - this.lastPointerDownAt < 2000;
      const hadMouseDown = this.lastMouseDownAt > 0 && now - this.lastMouseDownAt < 2000;
      const downAt = hadPointerDown ? this.lastPointerDownAt : hadMouseDown ? this.lastMouseDownAt : -1;
      const dwellMs = downAt >= 0 ? Math.round(now - downAt) : -1;
      const pointerType =
        (e as PointerEvent).pointerType ||
        this.lastPointerType ||
        '';

      const clickData: ClickProofData = {
        isTrusted: e.isTrusted,
        x: Math.round(e.clientX),
        y: Math.round(e.clientY),
        trailCount: this.moveTimestamps.length,
        centerOffsetPx,
        dwellMs,
        hadPointerDown,
        hadMouseDown,
        pointerType,
      };

      this.lastPointerDownAt = -1;
      this.lastMouseDownAt = -1;
      this.push('click', clickData);
    }, true);

    this.listen('scroll', () => {
      const now = performance.now();
      if (now - this.lastScroll < this.opts.scrollThrottleMs * this.throttleScale) return;
      this.lastScroll = now;
      this.push('scroll', { x: window.scrollX, y: window.scrollY });
    });

    this.listen('focus', () => this.push('focus', { target: 'window' }), true);
    this.listen('blur', () => this.push('focus', { target: 'blur' }), true);

    this.listen('resize', () => {
      this.push('resize', { w: window.innerWidth, h: window.innerHeight });
    });

    this.listen('keydown', (e: KeyboardEvent) => {
      // Privacy-safe: record timing only, never key values or input content
      this.push('keypress', { ts: e.timeStamp });
    });
  }

  stop(): void {
    this.active = false;
    for (const fn of this.cleanup) fn();
    this.cleanup = [];
  }

  /** Direct recording helper (useful for testing & custom event sources). */
  record(type: InteractionProof['type'], data: unknown): void {
    if (this.paused) return;
    this.push(type, data);
  }

  setBatteryState(level: number, charging: boolean): void {
    if (!charging && level < 0.1) {
      this.paused = true;
      this.throttleScale = 2;
    } else if (!charging && level < 0.2) {
      this.paused = false;
      this.throttleScale = 2;
    } else {
      this.paused = false;
      this.throttleScale = 1;
    }
  }

  drain(): InteractionProof[] {
    const batch = this.proofs.slice();
    this.proofs = [];
    return batch;
  }

  peek(): ReadonlyArray<InteractionProof> {
    return this.proofs;
  }

  get count(): number {
    return this.proofs.length;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  private monitorBattery(): void {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }) : null;
    if (!nav?.getBattery) return;
    nav.getBattery().then((battery) => {
      const update = (): void => this.setBatteryState(battery.level, battery.charging);
      update();
      battery.addEventListener?.('levelchange', update);
      battery.addEventListener?.('chargingchange', update);
      this.cleanup.push(() => {
        battery.removeEventListener?.('levelchange', update);
        battery.removeEventListener?.('chargingchange', update);
      });
    }).catch(() => {});
  }

  private push(type: InteractionProof['type'], data: unknown): void {
    if (this.paused) return;
    const timestamp = Date.now();
    const hash = quickHash(`${type}:${timestamp}:${JSON.stringify(data)}`);
    const proof: InteractionProof = { type, timestamp, data, hash };
    this.proofs.push(proof);
    if (this.proofs.length > this.opts.maxProofs) {
      this.proofs.splice(0, this.proofs.length - this.opts.maxProofs);
    }
    this.opts.onProof?.(proof);
  }

  private listen<K extends keyof WindowEventMap>(
    event: K,
    handler: (e: WindowEventMap[K]) => void,
    capture = false,
  ): void {
    window.addEventListener(event, handler, { capture, passive: true });
    this.cleanup.push(() => window.removeEventListener(event, handler, { capture }));
  }
}

function quickHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
