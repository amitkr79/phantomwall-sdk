/**
 * Reusable browser-canvas helpers for Phase 9 Anti-Vision rendering:
 * - drawVisualWatermark(): repeating diagonal session + UTC timestamp pixel watermark
 * - SpotlightCompositor: pre-blurred foveated reading band (zero per-frame allocation)
 */

export interface VisualWatermarkOptions {
  sessionId: string;
  /** Optional epoch ms or ISO timestamp string. Defaults to current UTC minute. */
  timestamp?: number | string;
  /** Optional label suffix. Defaults to 'DO NOT SCRAPE'. */
  label?: string;
  /** Ink opacity (0..0.3). Defaults to 0.08. */
  opacity?: number;
  /** RGB ink color tuple. Defaults to Mist & Slate blue '43, 92, 132'. */
  colorRgb?: string;
}

export function formatWatermarkStamp(timestamp?: number | string): string {
  if (typeof timestamp === 'string' && timestamp.length > 0) return timestamp;
  const d = typeof timestamp === 'number' ? new Date(timestamp) : new Date();
  return d.toISOString().slice(0, 16).replace('T', ' ') + 'Z';
}

/**
 * Paints a faint diagonal repeating watermark carrying session ID + UTC timestamp
 * directly into canvas pixels so even phone-camera photographs trace back to the session.
 */
export function drawVisualWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: VisualWatermarkOptions,
): void {
  const opacity = Math.max(0.02, Math.min(0.3, options.opacity ?? 0.08));
  const rgb = options.colorRgb ?? '43, 92, 132';
  const shortId = options.sessionId.slice(0, 12);
  const stamp = formatWatermarkStamp(options.timestamp);
  const suffix = options.label ? ` · ${options.label}` : '';
  const text = `PW:${shortId} · ${stamp}${suffix}`;

  ctx.save();
  ctx.rotate(-0.28);
  ctx.fillStyle = `rgba(${rgb}, ${opacity})`;
  ctx.font = '600 12px "IBM Plex Mono", Consolas, monospace';

  for (let y = -140; y < height + 280; y += 64) {
    for (let x = -220; x < width + 280; x += 360) {
      ctx.fillText(text, x, y);
    }
  }
  ctx.restore();
}

export interface SpotlightOptions {
  /** Height of the crisp horizontal reading band in px. Default: 60. */
  bandHeight?: number;
  /** Header height kept blurred/excluded at the top in px. Default: 0. */
  topOffset?: number;
  /** Blur radius applied once to the offscreen background buffer. Default: 8. */
  blurPx?: number;
  /** When true, keep the entire view blurred until natural human pointer kinematics are observed. Default: false. */
  requireKinematicUnlock?: boolean;
}

interface PointerSample {
  x: number;
  y: number;
  t: number;
}

/**
 * Zero-flicker foveated reading compositor.
 * Pre-renders a hardware-blurred copy once per content update so pointer moves
 * execute only two fast GPU drawImage() calls.
 */
export class SpotlightCompositor {
  private readonly blurCanvas: HTMLCanvasElement;
  private readonly blurCtx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;
  private readonly bandHeight: number;
  private readonly topOffset: number;
  private readonly blurPx: number;
  private readonly requireKinematicUnlock: boolean;
  private readonly pointerHistory: PointerSample[] = [];
  private unlocked = false;
  private enabled = true;
  private focusY: number;

  constructor(width: number, height: number, opts: SpotlightOptions = {}) {
    this.width = width;
    this.height = height;
    this.bandHeight = opts.bandHeight ?? 60;
    this.topOffset = opts.topOffset ?? 0;
    this.blurPx = opts.blurPx ?? 8;
    this.requireKinematicUnlock = opts.requireKinematicUnlock ?? false;
    this.unlocked = !this.requireKinematicUnlock;
    this.focusY = Math.max(this.topOffset + this.bandHeight / 2, height * 0.4);

    this.blurCanvas = document.createElement('canvas');
    this.blurCanvas.width = width;
    this.blurCanvas.height = height;
    const ctx = this.blurCanvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for SpotlightCompositor');
    this.blurCtx = ctx;
  }

  /** Rebuild the blurred background buffer once when source pixels change. */
  updateBase(source: HTMLCanvasElement): void {
    this.blurCtx.clearRect(0, 0, this.width, this.height);
    this.blurCtx.filter = `blur(${this.blurPx}px)`;
    this.blurCtx.drawImage(source, 0, 0);
    this.blurCtx.filter = 'none';
  }

  setFocusY(y: number): void {
    this.focusY = y;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  /**
   * Feeds pointer motion samples for kinematic spotlight gating.
   * Rejects single teleport jumps and perfectly linear synthetic paths;
   * unlocks once >= 4 samples show non-zero curvature or timing variance.
   */
  recordPointerMove(x: number, y: number, timestamp = performance.now()): boolean {
    this.focusY = y;
    this.pointerHistory.push({ x, y, t: timestamp });
    if (this.pointerHistory.length > 20) {
      this.pointerHistory.shift();
    }

    if (!this.unlocked && this.pointerHistory.length >= 4) {
      let hasCurvature = false;
      const dts: number[] = [];

      for (let i = 2; i < this.pointerHistory.length; i++) {
        const a = this.pointerHistory[i - 2]!;
        const b = this.pointerHistory[i - 1]!;
        const c = this.pointerHistory[i]!;
        const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (Math.abs(cross) > 10) hasCurvature = true;
      }

      for (let i = 1; i < this.pointerHistory.length; i++) {
        dts.push(this.pointerHistory[i]!.t - this.pointerHistory[i - 1]!.t);
      }
      const meanDt = dts.reduce((s, d) => s + d, 0) / dts.length;
      const dtVar = dts.reduce((s, d) => s + (d - meanDt) ** 2, 0) / dts.length;

      if (hasCurvature || dtVar > 2) {
        this.unlocked = true;
      }
    }

    return this.unlocked;
  }

  /** Composite sharp band over pre-blurred background (< 0.2 ms GPU draw). */
  draw(targetCtx: CanvasRenderingContext2D, sharpSource: HTMLCanvasElement): void {
    if (!this.enabled) {
      targetCtx.drawImage(sharpSource, 0, 0);
      return;
    }
    targetCtx.drawImage(this.blurCanvas, 0, 0);
    if (this.requireKinematicUnlock && !this.unlocked) {
      return;
    }
    targetCtx.save();
    targetCtx.beginPath();
    const y = Math.max(this.topOffset, this.focusY - this.bandHeight / 2);
    targetCtx.rect(0, y, this.width, this.bandHeight);
    targetCtx.clip();
    targetCtx.drawImage(sharpSource, 0, 0);
    targetCtx.restore();
  }

  destroy(): void {
    this.blurCanvas.width = 0;
    this.blurCanvas.height = 0;
  }
}
