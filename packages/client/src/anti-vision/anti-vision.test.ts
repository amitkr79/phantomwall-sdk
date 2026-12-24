import { describe, it, expect } from 'vitest';
import {
  splitFramesRGBA,
  evaluateSplitMetrics,
  splitFramesNPhaseRGBA,
  evaluateMultiPhaseMetrics,
  nextRandomizedPhaseIndex,
} from './anti-vision';

function makeTestImage(width: number, height: number, fillR: number, fillG: number, fillB: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = fillR;
    buf[i + 1] = fillG;
    buf[i + 2] = fillB;
    buf[i + 3] = 255;
  }
  return buf;
}

describe('Anti-Vision Dual-Phase Temporal Splitter', () => {
  it('achieves exact 0.0 blended MAE on interior pixels while strongly corrupting a single frame', () => {
    const w = 64;
    const h = 64;
    const src = makeTestImage(w, h, 128, 128, 128);
    const { frameA, frameB } = splitFramesRGBA(src, w, h, {
      seed: 'session-alpha-1',
      noiseAmplitude: 56,
      cellSize: 2,
    });

    const metrics = evaluateSplitMetrics(src, frameA, frameB);
    expect(metrics.blendedMae).toBe(0);
    expect(metrics.singleFrameMae).toBeGreaterThan(35);
    expect(metrics.frameLuminanceDelta).toBeLessThan(3);
  });

  it('keeps zero whole-screen luminance flash on white backgrounds with dark text', () => {
    const w = 64;
    const h = 64;
    const src = makeTestImage(w, h, 250, 250, 250);
    // Draw a dark text-like bar in the center
    for (let y = 24; y < 40; y++) {
      for (let x = 12; x < 52; x++) {
        const p = (y * w + x) * 4;
        src[p] = 28;
        src[p + 1] = 34;
        src[p + 2] = 42;
      }
    }

    const { frameA, frameB } = splitFramesRGBA(src, w, h, {
      seed: 'session-beta-2',
      noiseAmplitude: 48,
      cellSize: 2,
      vitPatchAmplitude: 14,
    });

    const metrics = evaluateSplitMetrics(src, frameA, frameB);
    expect(metrics.singleFrameMae).toBeGreaterThan(15);
    expect(metrics.frameLuminanceDelta).toBeLessThan(4);
  });

  it('produces deterministic frames per session seed and distinct noise across different seeds', () => {
    const src = makeTestImage(32, 32, 120, 130, 140);
    const r1 = splitFramesRGBA(src, 32, 32, { seed: 'seed-a', noiseAmplitude: 40 });
    const r2 = splitFramesRGBA(src, 32, 32, { seed: 'seed-a', noiseAmplitude: 40 });
    const r3 = splitFramesRGBA(src, 32, 32, { seed: 'seed-b', noiseAmplitude: 40 });

    expect(Array.from(r1.frameA)).toEqual(Array.from(r2.frameA));
    expect(Array.from(r1.frameA)).not.toEqual(Array.from(r3.frameA));
  });

  it('Anti-Vision v2 (3-phase secret sharing) defeats 2-frame screenshot averaging while full blend stays clean', () => {
    const w = 48;
    const h = 48;
    const src = makeTestImage(w, h, 128, 128, 128);
    const { frames, phases } = splitFramesNPhaseRGBA(src, w, h, {
      seed: 'v2-three-phase',
      phases: 3,
      noiseAmplitude: 54,
      cellSize: 2,
    });
    expect(phases).toBe(3);
    expect(frames).toHaveLength(3);

    const metrics = evaluateMultiPhaseMetrics(src, frames);
    expect(metrics.fullBlendMae).toBe(0);
    expect(metrics.singleFrameMae).toBeGreaterThan(15);
    expect(metrics.twoFrameAvgMae).toBeGreaterThan(8);
    expect(metrics.maxLuminanceDelta).toBeLessThan(4);

    // Non-periodic cadence never repeats previous index
    for (let i = 0; i < 10; i++) {
      const next = nextRandomizedPhaseIndex(i % 3, 3, i * 17 + 3);
      expect(next).not.toBe(i % 3);
    }
  });
});
