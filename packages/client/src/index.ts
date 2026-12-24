import type { InteractionProof } from '@phantomwall/core';
import { BehaviorCollector } from './telemetry/collector';
import { PoiSolver } from './poi/solver';
import type { PoiChallenge } from './poi/solver';
import { FragmentAssembler } from './fragments/assembler';
import type { ContentShard } from './fragments/assembler';
import { CanvasRenderer } from './canvas/renderer';
import { ShapeshifterMapper } from './shapeshifter/mapper';

export type { PoiChallenge } from './poi/solver';
export type { ContentShard } from './fragments/assembler';

export interface PhantomwallClientConfig {
  endpoint: string;
  sessionId?: string;
  beaconIntervalMs: number;
  canvasMode: boolean;
  fragmentMode: boolean;
  autoStart: boolean;
}

const DEFAULTS: PhantomwallClientConfig = {
  endpoint: '/__phantomwall',
  beaconIntervalMs: 5000,
  canvasMode: false,
  fragmentMode: false,
  autoStart: true,
};

export class PhantomwallClient {
  private config: PhantomwallClientConfig;
  private collector: BehaviorCollector;
  private solver: PoiSolver;
  private assembler: FragmentAssembler;
  private renderer: CanvasRenderer | null = null;
  private mapper: ShapeshifterMapper;
  private sessionId: string | null;
  private beaconTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config: Partial<PhantomwallClientConfig> = {}) {
    this.config = { ...DEFAULTS, ...config };
    this.collector = new BehaviorCollector();
    this.solver = new PoiSolver();
    this.assembler = new FragmentAssembler();
    this.mapper = new ShapeshifterMapper();
    this.sessionId = config.sessionId ?? null;

    if (this.config.autoStart && typeof window !== 'undefined') {
      const boot = (): void => {
        if ('requestIdleCallback' in window) {
          (window as Window & { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(() => this.start());
        } else {
          setTimeout(() => this.start(), 0);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
      } else {
        boot();
      }
    }
  }

  start(): void {
    this.collector.start();
    this.startBeacon();
    this.negotiate();
  }

  stop(): void {
    this.collector.stop();
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    this.renderer?.destroy();
  }

  async solveChallenge(challenge: PoiChallenge): Promise<boolean> {
    if (!this.sessionId) return false;
    const proofs = this.collector.drain();
    const solution = await this.solver.solve(challenge, proofs, this.sessionId);
    if (!solution) return false;

    await this.send('/poi/verify', solution);
    return true;
  }

  async renderProtected(container: HTMLElement, shards: ContentShard[], interactionHashes: string[]): Promise<void> {
    if (!this.sessionId) throw new Error('No active session');

    const result = await this.assembler.assemble(shards, this.sessionId, interactionHashes);

    if (this.config.canvasMode) {
      this.renderer = new CanvasRenderer(container);
      this.renderer.render(result.html);
    } else {
      container.innerHTML = result.html;
    }
  }

  initShapeshifter(seed: string, manifest: { classes: Record<string, string>; attrs: Record<string, string> }): void {
    this.mapper.initialize(seed, manifest);
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  // ── internals ──

  private async negotiate(): Promise<void> {
    try {
      const res = await fetch(`${this.config.endpoint}/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ts: Date.now() }),
      });
      if (!res.ok) return;
      const data = await res.json() as {
        sessionId: string;
        shapeshifter?: { seed: string; manifest: { classes: Record<string, string>; attrs: Record<string, string> } };
        challenge?: PoiChallenge;
      };

      this.sessionId = data.sessionId;

      if (data.shapeshifter) {
        this.mapper.initialize(data.shapeshifter.seed, data.shapeshifter.manifest);
      }

      if (data.challenge) {
        // Delay so telemetry collects real interaction first
        setTimeout(() => this.solveChallenge(data.challenge!), 2000);
      }
    } catch {
      // Silent — SDK must never break the host page
    }
  }

  private startBeacon(): void {
    this.beaconTimer = setInterval(() => {
      const proofs = this.collector.drain();
      if (proofs.length === 0) return;
      this.sendBeacon(proofs);
    }, this.config.beaconIntervalMs);
  }

  private sendBeacon(proofs: InteractionProof[]): void {
    const payload = JSON.stringify({
      sessionId: this.sessionId,
      proofs,
      ts: Date.now(),
    });

    if (navigator.sendBeacon) {
      navigator.sendBeacon(
        `${this.config.endpoint}/telemetry`,
        new Blob([payload], { type: 'application/json' }),
      );
    } else {
      this.send('/telemetry', { sessionId: this.sessionId, proofs, ts: Date.now() }).catch(() => {});
    }
  }

  private async send(path: string, body: unknown): Promise<Response> {
    return fetch(`${this.config.endpoint}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
      keepalive: true,
    });
  }
}

export { BehaviorCollector } from './telemetry/collector';
export { PoiSolver } from './poi/solver';
export { EntropyWorkerBridge } from './poi/worker-bridge';
export { FragmentAssembler, fetchShardWithRetry } from './fragments/assembler';
export { CanvasRenderer } from './canvas/renderer';
export { ShapeshifterMapper } from './shapeshifter/mapper';
export {
  splitFramesRGBA,
  evaluateSplitMetrics,
  splitFramesNPhaseRGBA,
  evaluateMultiPhaseMetrics,
  nextRandomizedPhaseIndex,
  type TemporalSplitOptions,
  type SplitFrameResult,
  type AntiVisionMetrics,
  type MultiPhaseSplitOptions,
  type MultiPhaseSplitResult,
  type MultiPhaseMetrics,
} from './anti-vision/anti-vision';
export {
  collectIntegritySignals,
  AttestationSigner,
  type IntegrityReport,
  type AttestedPayload,
} from './attestation/integrity';
export {
  drawVisualWatermark,
  formatWatermarkStamp,
  SpotlightCompositor,
  type VisualWatermarkOptions,
  type SpotlightOptions,
} from './anti-vision/compositor';
