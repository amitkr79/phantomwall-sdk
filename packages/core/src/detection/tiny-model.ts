import type { ClickProofData, DetectionPlugin, PhantomwallSession, ThreatSignal } from '../types';
import defaultModelData from '../data/behavior-model.json';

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
