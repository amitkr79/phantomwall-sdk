import { describe, it, expect } from 'vitest';
import {
  extractBehaviorFeatures,
  extractKinematicFeatures,
  scoreWithTinyModel,
  createTinyModelPlugin,
  createKinematicModelPlugin,
  getDefaultBehaviorModel,
  getDefaultKinematicModel,
  type MouseSample,
  type TreeEnsembleModelSpec,
} from './tiny-model';
import type { ClickProofData, PhantomwallSession } from '../types';

const humanClick: ClickProofData = {
  isTrusted: true,
  x: 112,
  y: 44,
  trailCount: 14,
  centerOffsetPx: 11.4,
  dwellMs: 88,
  hadPointerDown: true,
  hadMouseDown: true,
  pointerType: 'mouse',
  timeSinceLoadMs: 3200,
  integerCoordsRatio: 0.2,
  belowFold: false,
  scrolledBeforeClick: true,
};

const botClick: ClickProofData = {
  isTrusted: false,
  x: 200,
  y: 100,
  trailCount: 0,
  centerOffsetPx: 0.2,
  dwellMs: 3,
  hadPointerDown: false,
  hadMouseDown: false,
  pointerType: 'mouse',
  timeSinceLoadMs: 120,
  integerCoordsRatio: 1,
  belowFold: true,
  scrolledBeforeClick: false,
};

describe('Tiny ML Behavior Model Inference', () => {
  it('scores a normal human click well below the bot threshold', () => {
    const features = extractBehaviorFeatures(humanClick, 2.8);
    const pred = scoreWithTinyModel(features);
    expect(pred.isBot).toBe(false);
    expect(pred.probability).toBeLessThan(0.15);
    expect(pred.modelType).toBe('logistic_regression');
  });

  it('flags synthetic / AI-agent clicks with high probability and explainable contributors', () => {
    const features = extractBehaviorFeatures(botClick, 0.3);
    const pred = scoreWithTinyModel(features);
    expect(pred.isBot).toBe(true);
    expect(pred.probability).toBeGreaterThan(0.99);
    expect(pred.topContributors.length).toBeGreaterThan(0);
    expect(pred.topContributors[0]?.feature).toBe('isUntrusted');
  });

  it('supports exported decision-tree ensemble models cleanly', () => {
    const treeModel: TreeEnsembleModelSpec = {
      version: '1.0.0-tree',
      modelType: 'tree_ensemble',
      features: ['isUntrusted', 'noTrailNonTouch'],
      baseScore: -1.5,
      learningRate: 1.0,
      threshold: 0.5,
      trees: [
        [
          { feature: 0, threshold: 0.5, left: 1, right: 2 },
          { feature: -1, value: -0.5 },
          { feature: -1, value: 3.0 },
        ],
      ],
    };

    const humanPred = scoreWithTinyModel({ isUntrusted: 0, noTrailNonTouch: 0 }, treeModel);
    const botPred = scoreWithTinyModel({ isUntrusted: 1, noTrailNonTouch: 1 }, treeModel);
    expect(humanPred.isBot).toBe(false);
    expect(botPred.isBot).toBe(true);
    expect(botPred.probability).toBeGreaterThan(0.8);
  });

  it('works as a DetectionPlugin inside Phantomwall', async () => {
    const plugin = createTinyModelPlugin(getDefaultBehaviorModel());
    const session: PhantomwallSession = {
      id: 'ml-test',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
      requestCount: 1,
      score: 0,
      signals: [],
      interactionProofs: [{ type: 'click', timestamp: Date.now(), data: botClick, hash: 'h1' }],
      shapeshiftSeed: 's',
      watermarkSeed: 'w',
    };
    const sig = await plugin.analyze(session, {
      ip: '127.0.0.1',
      method: 'POST',
      url: '/__phantomwall/proof',
      headers: {},
    });
    expect(sig).not.toBeNull();
    expect(sig?.source).toBe('ml:behavior:logistic_regression');
  });

  it('loads the SapiMouse-trained GBDT model and separates linear CDP bots from curved human bursts', async () => {
    const model = getDefaultKinematicModel();
    expect(model.version).toBe('1.0.0-sapimouse-gbdt');
    expect(model.trees.length).toBe(20);

    // Linear constant-velocity CDP burst with fixed 16ms tick & integer coords
    const botBurst: MouseSample[] = Array.from({ length: 25 }, (_, i) => ({
      timestamp: i * 16,
      x: 100 + i * 20,
      y: 120 + i * 8,
    }));
    const botFeats = extractKinematicFeatures(botBurst);
    expect(botFeats).not.toBeNull();
    const botPred = scoreWithTinyModel(botFeats as unknown as Record<string, number>, model);
    expect(botPred.isBot).toBe(true);

    // Natural variable-timing curved burst with sub-pixel movement
    const humanBurst: MouseSample[] = [];
    let t = 0;
    for (let i = 0; i < 25; i++) {
      t += 9 + (i % 5) * 14 + (i % 2) * 7;
      humanBurst.push({
        timestamp: t,
        x: 100 + i * 9.3 + Math.sin(i * 0.65) * 18.4,
        y: 120 + i * 4.1 + Math.cos(i * 0.9) * 14.7,
      });
    }
    const humanFeats = extractKinematicFeatures(humanBurst);
    expect(humanFeats).not.toBeNull();
    const humanPred = scoreWithTinyModel(humanFeats as unknown as Record<string, number>, model);
    expect(humanPred.probability).toBeLessThan(botPred.probability);

    const plugin = createKinematicModelPlugin(model);
    const botSig = await plugin.analyze(
      {
        id: 'kin-test',
        ip: '127.0.0.1',
        userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
        startedAt: Date.now(),
        lastActivityAt: Date.now(),
        requestCount: 1,
        score: 0,
        signals: [],
        interactionProofs: botBurst.map((d, i) => ({ type: 'mouse', timestamp: d.timestamp, data: { x: d.x, y: d.y }, hash: `m${i}` })),
        shapeshiftSeed: 's',
        watermarkSeed: 'w',
      },
      { ip: '127.0.0.1', method: 'POST', url: '/__phantomwall/proof', headers: {} },
    );
    expect(botSig).not.toBeNull();
    expect(botSig?.source).toBe('ml:kinematic:tree_ensemble');
  });
});
