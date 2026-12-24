import type { ClickProofData, DetectionPlugin, PhantomwallSession, ThreatSignal } from '../types';
import defaultModelData from '../data/behavior-model.json';
import defaultKinematicModelData from '../data/kinematic-model-gbdt.json';

export interface LogisticModelSpec {
  version: string;
  modelType: 'logistic_regression';
  trainingSource?: string;
  updatedAt?: string;
  features: string[];
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
  threshold: number;
}

export interface DecisionTreeNode {
  /** Feature index to split on; -1 indicates a leaf node */
  feature: number;
  /** Split threshold (<= goes left, > goes right) */
  threshold?: number;
  left?: number;
  right?: number;
  /** Leaf logit / score contribution */
  value?: number;
}

export interface TreeEnsembleModelSpec {
  version: string;
  modelType: 'tree_ensemble';
  trainingSource?: string;
  updatedAt?: string;
  features: string[];
  baseScore: number;
  learningRate: number;
  trees: DecisionTreeNode[][];
  threshold: number;
}

export type TinyModelSpec = LogisticModelSpec | TreeEnsembleModelSpec;

export interface BehaviorFeatureVector {
  isUntrusted: number;
  missingPointerSequence: number;
  noTrailNonTouch: number;
  lowTrailNonTouch: number;
  instantDwell: number;
  exactCenterClick: number;
  instantPostLoad: number;
  integerCoordsOnly: number;
  noScrollBelowFold: number;
  lowTimingEntropy: number;
}

export interface TinyModelPrediction {
  /** Bot probability in [0, 1] */
  probability: number;
  /** Raw linear logit before sigmoid */
  logit: number;
  isBot: boolean;
  modelVersion: string;
  modelType: TinyModelSpec['modelType'];
  topContributors: Array<{ feature: string; contribution: number }>;
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

/**
 * Extracts normalized numeric features from a click proof and optional session timing entropy.
 * Must stay 1:1 with the feature order in `colab_train_behavior_model.ipynb`.
 */
export function extractBehaviorFeatures(
  click: ClickProofData,
  timingEntropyBits?: number,
): BehaviorFeatureVector {
  const isTouch = click.pointerType === 'touch';
  return {
    isUntrusted: click.isTrusted ? 0 : 1,
    missingPointerSequence: !click.hadPointerDown && !click.hadMouseDown ? 1 : 0,
    noTrailNonTouch: !isTouch && click.trailCount === 0 ? 1 : 0,
    lowTrailNonTouch: !isTouch && click.trailCount > 0 && click.trailCount <= 2 ? 1 : 0,
    instantDwell: click.dwellMs >= 0 && click.dwellMs < 15 ? 1 : 0,
    exactCenterClick: click.centerOffsetPx >= 0 && click.centerOffsetPx <= 1.5 ? 1 : 0,
    instantPostLoad: typeof click.timeSinceLoadMs === 'number' && click.timeSinceLoadMs >= 0 && click.timeSinceLoadMs < 400 ? 1 : 0,
    integerCoordsOnly: !isTouch && click.trailCount >= 5 && (click.integerCoordsRatio ?? 0) >= 0.98 ? 1 : 0,
    noScrollBelowFold: click.belowFold === true && click.scrolledBeforeClick === false ? 1 : 0,
    lowTimingEntropy: typeof timingEntropyBits === 'number' && timingEntropyBits < 1.0 ? 1 : 0,
  };
}

function evalTree(nodes: DecisionTreeNode[], x: number[]): number {
  let idx = 0;
  for (let depth = 0; depth < 32; depth++) {
    const node = nodes[idx];
    if (!node) return 0;
    if (node.feature < 0 || node.value !== undefined) return node.value ?? 0;
    const val = x[node.feature] ?? 0;
    const next = val <= (node.threshold ?? 0) ? node.left : node.right;
    if (next === undefined || next === idx) return node.value ?? 0;
    idx = next;
  }
  return 0;
}

/**
 * Pure, zero-dependency inference for tiny JSON models (logistic regression or tree ensemble).
 * Typical latency: < 0.01 ms per evaluation.
 */
export function scoreWithTinyModel(
  input: Record<string, number> | BehaviorFeatureVector,
  model: TinyModelSpec = defaultModelData as LogisticModelSpec,
): TinyModelPrediction {
  const rec = input as Record<string, number>;
  const x = model.features.map((f) => {
    const v = rec[f];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  });

  if (model.modelType === 'logistic_regression') {
    let logit = model.bias;
    const contributors: Array<{ feature: string; contribution: number }> = [];

    for (let i = 0; i < model.features.length; i++) {
      const mean = model.mean[i] ?? 0;
      const std = model.std[i] && model.std[i]! !== 0 ? model.std[i]! : 1;
      const weight = model.weights[i] ?? 0;
      const contribution = ((x[i]! - mean) / std) * weight;
      logit += contribution;
      if (Math.abs(contribution) > 0.001) {
        contributors.push({ feature: model.features[i]!, contribution: Number(contribution.toFixed(3)) });
      }
    }

    contributors.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    const probability = Number(sigmoid(logit).toFixed(4));

    return {
      probability,
      logit: Number(logit.toFixed(4)),
      isBot: probability >= model.threshold,
      modelVersion: model.version,
      modelType: model.modelType,
      topContributors: contributors.slice(0, 4),
    };
  }

  let logit = model.baseScore;
  for (const tree of model.trees) {
    logit += model.learningRate * evalTree(tree, x);
  }
  const probability = Number(sigmoid(logit).toFixed(4));
  return {
    probability,
    logit: Number(logit.toFixed(4)),
    isBot: probability >= model.threshold,
    modelVersion: model.version,
    modelType: model.modelType,
    topContributors: [],
  };
}

/**
 * Wraps any tiny JSON model (including one retrained in Google Colab) as a DetectionPlugin.
 */
export function createTinyModelPlugin(
  model: TinyModelSpec = defaultModelData as LogisticModelSpec,
  weight = 0.85,
): DetectionPlugin {
  return {
    name: `tiny-ml:${model.version}`,
    weight,
    async analyze(session: PhantomwallSession): Promise<ThreatSignal | null> {
      const clicks = session.interactionProofs.filter((p) => p.type === 'click');
      if (clicks.length === 0) return null;

      const latest = clicks[clicks.length - 1]!.data as ClickProofData;
      if (!latest || typeof latest.isTrusted !== 'boolean') return null;

      const features = extractBehaviorFeatures(latest);
      const pred = scoreWithTinyModel(features, model);
      if (pred.probability < 0.25) return null;

      return {
        source: `ml:behavior:${model.modelType}`,
        weight,
        confidence: Math.min(0.95, 0.55 + pred.probability * 0.4),
        value: {
          score: pred.probability,
          modelVersion: pred.modelVersion,
          isBot: pred.isBot,
          topContributors: pred.topContributors,
        },
        timestamp: Date.now(),
      };
    },
  };
}

export function getDefaultBehaviorModel(): LogisticModelSpec {
  return defaultModelData as LogisticModelSpec;
}

export interface MouseSample {
  timestamp: number;
  x: number;
  y: number;
}

export interface KinematicFeatureVector {
  meanSpeed: number;
  speedStd: number;
  maxSpeed: number;
  meanAccel: number;
  straightnessRatio: number;
  angularVelocityStd: number;
  dtStd: number;
  integerCoordsRatio: number;
}

function arrayStd(values: number[]): number {
  if (values.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i]!;
  const mean = sum / values.length;
  let variance = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i]! - mean;
    variance += d * d;
  }
  return Math.sqrt(variance / values.length);
}

/**
 * Extracts the exact 8 kinematic features matching `colab_train_sapimouse_kinematic.ipynb`.
 * Returns null if the burst has fewer than 6 valid samples or negligible movement.
 */
export function extractKinematicFeatures(samples: MouseSample[]): KinematicFeatureVector | null {
  if (samples.length < 6) return null;

  const rawDt: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    rawDt.push(samples[i]!.timestamp - samples[i - 1]!.timestamp);
  }
  const posDt = rawDt.filter((d) => d > 0).sort((a, b) => a - b);
  if (posDt.length < 4) return null;

  // Convert float seconds to ms if timestamps look like seconds
  const medianPosDt = posDt[Math.floor(posDt.length / 2)]!;
  const dtScale = medianPosDt < 1.0 ? 1000.0 : 1.0;

  const speeds: number[] = [];
  const dtv: number[] = [];
  const angles: number[] = [];
  let totalPath = 0;

  for (let i = 1; i < samples.length; i++) {
    const dt = (samples[i]!.timestamp - samples[i - 1]!.timestamp) * dtScale;
    if (dt <= 0) continue;
    const dx = samples[i]!.x - samples[i - 1]!.x;
    const dy = samples[i]!.y - samples[i - 1]!.y;
    const dist = Math.hypot(dx, dy);
    speeds.push(dist / dt);
    dtv.push(dt);
    angles.push(Math.atan2(dy, dx));
    totalPath += dist;
  }

  if (speeds.length < 4 || totalPath < 10.0) return null;

  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  const straightDist = Math.hypot(last.x - first.x, last.y - first.y);
  const straightnessRatio = Math.min(1.0, straightDist / totalPath);

  let speedSum = 0;
  let maxSpeed = 0;
  for (let i = 0; i < speeds.length; i++) {
    const s = speeds[i]!;
    speedSum += s;
    if (s > maxSpeed) maxSpeed = s;
  }
  const meanSpeed = speedSum / speeds.length;

  let accelSum = 0;
  let accelCount = 0;
  for (let i = 1; i < speeds.length; i++) {
    accelSum += Math.abs(speeds[i]! - speeds[i - 1]!) / Math.max(dtv[i]!, 1e-3);
    accelCount++;
  }
  const meanAccel = accelCount > 0 ? accelSum / accelCount : 0;

  const dAngles: number[] = [];
  for (let i = 1; i < angles.length; i++) {
    const diff = angles[i]! - angles[i - 1]!;
    dAngles.push(Math.atan2(Math.sin(diff), Math.cos(diff)));
  }

  let intPts = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i]!;
    if (Number.isInteger(p.x) && Number.isInteger(p.y)) intPts++;
  }

  return {
    meanSpeed,
    speedStd: arrayStd(speeds),
    maxSpeed,
    meanAccel,
    straightnessRatio,
    angularVelocityStd: dAngles.length > 0 ? arrayStd(dAngles) : 0,
    dtStd: arrayStd(dtv),
    integerCoordsRatio: intPts / samples.length,
  };
}

export function getDefaultKinematicModel(): TreeEnsembleModelSpec {
  return defaultKinematicModelData as TreeEnsembleModelSpec;
}

/**
 * Wraps the SapiMouse-trained Tiny GBDT kinematic model as a DetectionPlugin.
 * Scores continuous mouse bursts (`>= 6` samples) in `< 0.01 ms`.
 */
export function createKinematicModelPlugin(
  model: TinyModelSpec = defaultKinematicModelData as TreeEnsembleModelSpec,
  weight = 0.85,
): DetectionPlugin {
  return {
    name: `tiny-kinematic:${model.version}`,
    weight,
    async analyze(session: PhantomwallSession): Promise<ThreatSignal | null> {
      const mouseProofs = session.interactionProofs.filter((p) => p.type === 'mouse');
      if (mouseProofs.length < 6) return null;

      const tail = mouseProofs.slice(-25).map((p) => {
        const d = p.data as { x: number; y: number };
        return { timestamp: p.timestamp, x: d.x, y: d.y };
      });
      const features = extractKinematicFeatures(tail);
      if (!features) return null;

      const pred = scoreWithTinyModel(features as unknown as Record<string, number>, model);
      if (pred.probability < 0.35) return null;

      return {
        source: `ml:kinematic:${model.modelType}`,
        weight,
        confidence: Math.min(0.95, 0.55 + pred.probability * 0.4),
        value: {
          score: pred.probability,
          modelVersion: pred.modelVersion,
          isBot: pred.isBot,
          features,
        },
        timestamp: Date.now(),
      };
    },
  };
}
