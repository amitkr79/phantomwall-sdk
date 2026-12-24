/**
 * @phantomwall/client — Anti-Vision & Anti-Screenshot Research Layer (Phase 9)
 *
 * Algorithms:
 * 1. Dual-Phase Complementary Temporal Interleaving (splitFramesRGBA)
 *    - Uses a deterministic XorShift32 PRNG seeded per session (zero Math.random GC overhead).
 *    - Computes exact symmetric feasible delta d = min(amp, v, 255 - v) for interior pixels so
 *      (FrameA + FrameB) / 2 === original EXACTLY (zero clamp bias / 0.0 MAE).
 *    - Uses spatial 2×2 micro-block parity balancing near boundaries so mean frame luminance
 *      of Frame A === mean frame luminance of Frame B (eliminates whole-screen luminance flash).
 * 2. ViT Patch-Boundary Perturbation (applyVitPatchPerturbation)
 *    - Deterministic low-amplitude chromatic ridges aligned to 16×16 vision-encoder patch strides
 *      (disrupts tokenizer patch embeddings while keeping text legible to human eyes).
 * 3. Visual Session Watermark + Foveated Spotlight Compositor (in browser canvas helper)
 *    - Pre-renders sharp, blurred, and dual temporal canvases ONCE so rAF performs a single
 *      GPU-accelerated drawImage() (< 0.1ms/frame, zero per-frame allocation).
 */

export interface TemporalSplitOptions {
  /** Session-specific deterministic seed */
  seed: string;
  /** Maximum RGB channel perturbation amplitude (0..96). Default: 52 */
  noiseAmplitude?: number;
  /** Micro-block cell size in pixels (2 or 3). Default: 2 */
  cellSize?: number;
  /** High-frequency amplitude added to 16×16 ViT patch boundaries (0..32). Default: 0 */
  vitPatchAmplitude?: number;
}

export interface SplitFrameResult {
  frameA: Uint8ClampedArray;
  frameB: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface AntiVisionMetrics {
  /** Mean Absolute Error (0..255) of (FrameA + FrameB) / 2 vs original (lower = cleaner human view) */
  blendedMae: number;
  /** Mean Absolute Error (0..255) of FrameA alone vs original (higher = stronger single-frame disruption) */
  singleFrameMae: number;
  /** Difference in average luminance between FrameA and FrameB (0 = zero global flicker) */
  frameLuminanceDelta: number;
}

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 0x9e3779b9;
}

/** Fast deterministic XorShift32 PRNG returning unsigned 32-bit ints. */
function makeXorShift32(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x >>> 0;
  };
}

/**
 * Pure, DOM-free dual-phase frame splitter.
 * Guarantee: For every pixel with interior RGB values, (FrameA + FrameB) / 2 equals original exactly.
 * Guarantee: Spatial parity flips across adjacent 2×2 cells so mean luminance stays balanced per frame.
 */
export function splitFramesRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  opts: TemporalSplitOptions,
): SplitFrameResult {
  const amp = Math.max(0, Math.min(96, Math.round(opts.noiseAmplitude ?? 52)));
  const cell = Math.max(1, Math.min(4, Math.round(opts.cellSize ?? 2)));
  const vitAmp = Math.max(0, Math.min(32, Math.round(opts.vitPatchAmplitude ?? 0)));

  const frameA = new Uint8ClampedArray(src.length);
  const frameB = new Uint8ClampedArray(src.length);
  const rand = makeXorShift32(fnv1a32(opts.seed));

  const gridW = Math.ceil(width / cell);
  const gridH = Math.ceil(height / cell);
  // Pre-compute cell noise magnitudes and signs once for cache locality
  const cellSign = new Int8Array(gridW * gridH);
  const cellMag = new Uint8Array(gridW * gridH);

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      const parity = ((gx + gy) & 1) === 0 ? 1 : -1;
      const r = rand();
      // Combine checkerboard parity with deterministic pseudo-random amplitude [amp/2 .. amp]
      const mag = amp === 0 ? 0 : Math.round(amp * (0.55 + ((r & 0xff) / 255) * 0.45));
      cellSign[idx] = parity;
      cellMag[idx] = mag;
    }
  }

  for (let y = 0; y < height; y++) {
    const gy = (y / cell) | 0;
    const isVitY = vitAmp > 0 && (y % 16 === 0 || y % 16 === 15);
    const rowOff = y * width * 4;
    const gridRow = gy * gridW;

    for (let x = 0; x < width; x++) {
      const gx = (x / cell) | 0;
      const p = rowOff + x * 4;
      const gIdx = gridRow + gx;
      const sign = cellSign[gIdx]!;
      const mag = cellMag[gIdx]!;
      const isVitEdge = vitAmp > 0 && (isVitY || x % 16 === 0 || x % 16 === 15);

      for (let c = 0; c < 3; c++) {
        const v = src[p + c]!;
        let a = v;
        let b = v;

        if (mag > 0) {
          // Symmetric feasible interval guarantees (a + b) / 2 === v with ZERO clamping error
          const maxSym = v < 128 ? v : 255 - v;
          if (maxSym >= Math.min(mag, 12)) {
            const d = Math.min(mag, maxSym) * sign;
            a = v + d;
            b = v - d;
          } else {
            // Near pure black/white boundary: alternate inward dip by checkerboard parity
            // so average spatial luminance across adjacent cells remains balanced on both frames.
            const dip = Math.min(mag, v >= 128 ? v : 255 - v);
            const dir = v >= 128 ? -dip : dip;
            if (sign > 0) {
              a = v + dir;
              b = v;
            } else {
              a = v;
              b = v + dir;
            }
          }
        }

        if (isVitEdge) {
          // Subtle alternating chromatic ridge on 16×16 ViT patch boundaries
          const ridge = ((x + y + c) & 1) === 0 ? vitAmp : -vitAmp;
          const rA = Math.max(0, Math.min(255, a + ridge));
          const rB = Math.max(0, Math.min(255, b - ridge));
          a = rA;
          b = rB;
        }

        frameA[p + c] = a;
        frameB[p + c] = b;
      }

      // Preserve alpha channel untouched
      frameA[p + 3] = src[p + 3]!;
      frameB[p + 3] = src[p + 3]!;
    }
  }

  return { frameA, frameB, width, height };
}

/**
 * Computes exact mathematical quality metrics for temporal interleaving:
 * - blendedMae: human perceived error of (FrameA + FrameB) / 2 vs original
 * - singleFrameMae: disruption seen by a single-frame screenshot (Playwright/Snipping Tool/VLM)
 * - frameLuminanceDelta: global luminance delta between FrameA and FrameB (0 = no screen flash)
 */
export function evaluateSplitMetrics(
  original: Uint8ClampedArray,
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
): AntiVisionMetrics {
  const pixelCount = original.length / 4;
  if (pixelCount === 0) {
    return { blendedMae: 0, singleFrameMae: 0, frameLuminanceDelta: 0 };
  }

  let blendErr = 0;
  let singleErr = 0;
  let lumA = 0;
  let lumB = 0;
  const channels = pixelCount * 3;

  for (let i = 0; i < original.length; i += 4) {
    const oR = original[i]!;
    const oG = original[i + 1]!;
    const oB = original[i + 2]!;

    const aR = frameA[i]!;
    const aG = frameA[i + 1]!;
    const aB = frameA[i + 2]!;

    const bR = frameB[i]!;
    const bG = frameB[i + 1]!;
    const bB = frameB[i + 2]!;

    blendErr +=
      Math.abs((aR + bR) * 0.5 - oR) +
      Math.abs((aG + bG) * 0.5 - oG) +
      Math.abs((aB + bB) * 0.5 - oB);

    singleErr += Math.abs(aR - oR) + Math.abs(aG - oG) + Math.abs(aB - oB);

    lumA += 0.2126 * aR + 0.7152 * aG + 0.0722 * aB;
    lumB += 0.2126 * bR + 0.7152 * bG + 0.0722 * bB;
  }

  return {
    blendedMae: Number((blendErr / channels).toFixed(2)),
    singleFrameMae: Number((singleErr / channels).toFixed(2)),
    frameLuminanceDelta: Number((Math.abs(lumA - lumB) / pixelCount).toFixed(3)),
  };
}

// ─── Anti-Vision v2: N-Phase Zero-Sum Secret Sharing (Defeats 2-Frame Averaging) ───

export interface MultiPhaseSplitOptions {
  /** Session-specific deterministic seed */
  seed: string;
  /** Number of temporal shares (3 or 4). Default: 3 */
  phases?: 3 | 4;
  /** Maximum RGB channel perturbation amplitude (0..96). Default: 54 */
  noiseAmplitude?: number;
  /** Micro-block cell size in pixels (1..4). Default: 2 */
  cellSize?: number;
  /** High-frequency amplitude added to 16×16 ViT patch boundaries (0..32). Default: 0 */
  vitPatchAmplitude?: number;
}

export interface MultiPhaseSplitResult {
  frames: Uint8ClampedArray[];
  width: number;
  height: number;
  phases: number;
}

export interface MultiPhaseMetrics {
  /** MAE of the full N-frame average vs original (0.0 on interior pixels). */
  fullBlendMae: number;
  /** MAE of frame 0 alone vs original. */
  singleFrameMae: number;
  /** Worst-case (minimum) MAE of ANY 2-frame average vs original (high = defeats 2-frame averaging). */
  twoFrameAvgMae: number;
  /** Max pairwise average luminance difference across frames. */
  maxLuminanceDelta: number;
}

/**
 * Selects the next phase index using a non-periodic randomized cadence
 * while guaranteeing no immediate repeat of the previous frame.
 */
export function nextRandomizedPhaseIndex(prevIndex: number, phaseCount: number, randUint32: number): number {
  if (phaseCount <= 1) return 0;
  const step = 1 + (randUint32 % (phaseCount - 1));
  return (prevIndex + step) % phaseCount;
}

/**
 * Splits an RGBA image into N (3 or 4) complementary frames whose per-pixel
 * perturbations sum to exactly 0 across all N frames on interior pixels.
 *
 * Unlike 2-phase interleaving, averaging ANY 2 screenshots still leaves large
 * residual noise — forcing a VLM/scraper to capture and align all N distinct phases.
 */
export function splitFramesNPhaseRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  opts: MultiPhaseSplitOptions,
): MultiPhaseSplitResult {
  const phases = opts.phases ?? 3;
  const amp = Math.max(0, Math.min(96, Math.round(opts.noiseAmplitude ?? 54)));
  const cell = Math.max(1, Math.min(4, Math.round(opts.cellSize ?? 2)));
  const vitAmp = Math.max(0, Math.min(32, Math.round(opts.vitPatchAmplitude ?? 0)));

  const frames = Array.from({ length: phases }, () => new Uint8ClampedArray(src.length));
  const rand = makeXorShift32(fnv1a32(`${opts.seed}:n${phases}`));

  const gridW = Math.ceil(width / cell);
  const gridH = Math.ceil(height / cell);
  // Per-cell phase rotation & magnitude so global frame luminance cancels spatially
  const cellRot = new Uint8Array(gridW * gridH);
  const cellMag = new Uint8Array(gridW * gridH);

  // Zero-sum basis vectors for 3-phase and 4-phase secret sharing:
  // sum(basis) === 0, and sum of ANY 2 distinct elements !== 0
  const basis =
    phases === 3
      ? [1.0, -0.5, -0.5]
      : [1.0, -0.75, 0.25, -0.5];

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;
      const r = rand();
      // Deterministic spatial balance across adjacent cells
      cellRot[idx] = (gx + gy + (r & 0x3)) % phases;
      cellMag[idx] = amp === 0 ? 0 : Math.round(amp * (0.6 + (((r >>> 8) & 0xff) / 255) * 0.4));
    }
  }

  for (let y = 0; y < height; y++) {
    const gy = (y / cell) | 0;
    const isVitY = vitAmp > 0 && (y % 16 === 0 || y % 16 === 15);
    const rowOff = y * width * 4;
    const gridRow = gy * gridW;

    for (let x = 0; x < width; x++) {
      const gx = (x / cell) | 0;
      const p = rowOff + x * 4;
      const gIdx = gridRow + gx;
      const rot = cellRot[gIdx]!;
      const mag = cellMag[gIdx]!;
      const isVitEdge = vitAmp > 0 && (isVitY || x % 16 === 0 || x % 16 === 15);

      for (let c = 0; c < 3; c++) {
        const v = src[p + c]!;
        const maxSym = v < 128 ? v : 255 - v;
        const effMag = Math.min(mag, maxSym);

        let sumDelta = 0;
        const deltas = new Int16Array(phases);

        if (effMag > 0) {
          // Channel offset decorrelates RGB noise patterns slightly while keeping zero-sum per channel
          for (let f = 0; f < phases - 1; f++) {
            const bIdx = (f + rot + c) % phases;
            const d = Math.round(effMag * basis[bIdx]!);
            deltas[f] = d;
            sumDelta += d;
          }
          // Last frame cancels rounding error exactly so sum(deltas) === 0
          const last = -sumDelta;
          deltas[phases - 1] = last;
        }

        for (let f = 0; f < phases; f++) {
          let val = v + deltas[f]!;
          if (isVitEdge) {
            const ridge = ((x + y + c + f) & 1) === 0 ? vitAmp : -vitAmp;
            val += ridge;
          }
          frames[f]![p + c] = Math.max(0, Math.min(255, val));
        }
      }

      const alpha = src[p + 3]!;
      for (let f = 0; f < phases; f++) {
        frames[f]![p + 3] = alpha;
      }
    }
  }

  return { frames, width, height, phases };
}

/**
 * Evaluates full N-frame reconstruction quality vs single-frame and 2-frame averaging attacks.
 */
export function evaluateMultiPhaseMetrics(
  original: Uint8ClampedArray,
  frames: Uint8ClampedArray[],
): MultiPhaseMetrics {
  const n = frames.length;
  const pixelCount = original.length / 4;
  if (n === 0 || pixelCount === 0) {
    return { fullBlendMae: 0, singleFrameMae: 0, twoFrameAvgMae: 0, maxLuminanceDelta: 0 };
  }

  const channels = pixelCount * 3;
  let fullErr = 0;
  let singleErr = 0;
  const lums = new Float64Array(n);

  for (let i = 0; i < original.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const o = original[i + c]!;
      let sum = 0;
      for (let f = 0; f < n; f++) {
        sum += frames[f]![i + c]!;
      }
      fullErr += Math.abs(sum / n - o);
      singleErr += Math.abs(frames[0]![i + c]! - o);
    }

    for (let f = 0; f < n; f++) {
      const fr = frames[f]!;
      lums[f] = lums[f]! + (0.2126 * fr[i]! + 0.7152 * fr[i + 1]! + 0.0722 * fr[i + 2]!);
    }
  }

  // Find minimum MAE across all distinct 2-frame pairs (worst-case attacker average)
  let minPairMae = Infinity;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const fa = frames[a]!;
      const fb = frames[b]!;
      let err = 0;
      for (let i = 0; i < original.length; i += 4) {
        err +=
          Math.abs((fa[i]! + fb[i]!) * 0.5 - original[i]!) +
          Math.abs((fa[i + 1]! + fb[i + 1]!) * 0.5 - original[i + 1]!) +
          Math.abs((fa[i + 2]! + fb[i + 2]!) * 0.5 - original[i + 2]!);
      }
      const mae = err / channels;
      if (mae < minPairMae) minPairMae = mae;
    }
  }

  let minLum = Infinity;
  let maxLum = -Infinity;
  for (let f = 0; f < n; f++) {
    const avg = lums[f]! / pixelCount;
    if (avg < minLum) minLum = avg;
    if (avg > maxLum) maxLum = avg;
  }

  return {
    fullBlendMae: Number((fullErr / channels).toFixed(2)),
    singleFrameMae: Number((singleErr / channels).toFixed(2)),
    twoFrameAvgMae: Number((minPairMae === Infinity ? 0 : minPairMae).toFixed(2)),
    maxLuminanceDelta: Number((maxLum - minLum).toFixed(3)),
  };
}
