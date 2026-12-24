import type { PhantomwallSession, ThreatSignal, InteractionProof, ClickProofData } from '../types';
import { RingBuffer } from '../utils/ring-buffer';

const SCROLL_BUFFER_SIZE = 200;
const MOUSE_BUFFER_SIZE = 300;
const EVENT_BUFFER_SIZE = 500;
const CLICK_BUFFER_SIZE = 50;
const MIN_SCROLL_EVENTS = 5;
const MIN_MOUSE_EVENTS = 5;

interface ScrollEvent {
  timestamp: number;
  y: number;
}

interface MouseEvent {
  timestamp: number;
  x: number;
  y: number;
}

interface SessionState {
  scrolls: RingBuffer<ScrollEvent>;
  mouse: RingBuffer<MouseEvent>;
  events: RingBuffer<number>;
  clicks: RingBuffer<ClickProofData>;
  lastProofIndex: number;
}

interface BehaviorConfig {
  routeSensitivity?: Record<string, number>;
}

const sessionStates = new Map<string, SessionState>();

function getOrCreateState(sessionId: string): SessionState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = {
      scrolls: new RingBuffer(SCROLL_BUFFER_SIZE),
      mouse: new RingBuffer(MOUSE_BUFFER_SIZE),
      events: new RingBuffer(EVENT_BUFFER_SIZE),
      clicks: new RingBuffer(CLICK_BUFFER_SIZE),
      lastProofIndex: 0,
    };
    sessionStates.set(sessionId, state);
  }
  return state;
}

function ingestProofs(state: SessionState, proofs: InteractionProof[]): void {
  for (let i = state.lastProofIndex; i < proofs.length; i++) {
    const proof = proofs[i]!;
    state.events.push(proof.timestamp);

    if (proof.type === 'scroll') {
      const d = proof.data as { y: number };
      state.scrolls.push({ timestamp: proof.timestamp, y: d.y });
    } else if (proof.type === 'mouse') {
      const d = proof.data as { x: number; y: number };
      state.mouse.push({ timestamp: proof.timestamp, x: d.x, y: d.y });
    } else if (proof.type === 'click') {
      const d = proof.data as ClickProofData;
      if (d && typeof d.isTrusted === 'boolean') {
        state.clicks.push(d);
      }
    }
  }
  state.lastProofIndex = proofs.length;
}

export interface ClickAgentAssessment {
  score: number;
  confidence: number;
  reasons: string[];
  latestClick: ClickProofData;
}

/**
 * Pure click-level analyzer targeting browser-operating AI agents (Gemini in Chrome,
 * Operator, Computer Use, CDP/Playwright scripts) and synthetic JS `.click()` calls.
 */
export function evaluateClickEvent(c: ClickProofData): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const isTouch = c.pointerType === 'touch';

  if (!c.isTrusted) {
    score += 0.65;
    reasons.push('untrusted_synthetic_click');
  }

  if (!c.hadPointerDown && !c.hadMouseDown) {
    score += 0.45;
    reasons.push('missing_pointer_sequence');
  }

  if (!isTouch) {
    if (c.trailCount === 0) {
      score += 0.40;
      reasons.push('teleport_click_no_trail');
    } else if (c.trailCount <= 2) {
      score += 0.20;
      reasons.push('minimal_pointer_trail');
    }
  }

  if (c.dwellMs >= 0 && c.dwellMs < 15) {
    score += 0.30;
    reasons.push('instant_dwell_time');
  }

  if (c.centerOffsetPx >= 0 && c.centerOffsetPx <= 1.5) {
    score += 0.25;
    reasons.push('exact_center_click');
  }

  if (typeof c.timeSinceLoadMs === 'number' && c.timeSinceLoadMs >= 0 && c.timeSinceLoadMs < 400) {
    score += 0.30;
    reasons.push('instant_post_load_click');
  }

  if (
    !isTouch &&
    c.trailCount >= 5 &&
    typeof c.integerCoordsRatio === 'number' &&
    c.integerCoordsRatio >= 0.98
  ) {
    score += 0.25;
    reasons.push('integer_only_pointer_coords');
  }

  if (c.belowFold === true && c.scrolledBeforeClick === false) {
    score += 0.20;
    reasons.push('no_scroll_before_below_fold_click');
  }

  return { score: Math.min(1, Number(score.toFixed(3))), reasons };
}

export function analyzeClickAgent(clicks: ClickProofData[]): ThreatSignal | null {
  if (clicks.length === 0) return null;

  const evals = clicks.map(evaluateClickEvent);
  const maxEval = evals.reduce((best, cur) => (cur.score > best.score ? cur : best), evals[0]!);
  const latestIdx = clicks.length - 1;
  const latestEval = evals[latestIdx]!;
  const score = Math.max(latestEval.score, maxEval.score * 0.9);

  if (score < 0.2) return null;

  const allReasons = Array.from(new Set(evals.flatMap((e) => e.reasons)));
  const anyUntrusted = clicks.some((c) => !c.isTrusted);
  const confidence = anyUntrusted ? 0.95 : Math.min(0.90, 0.55 + clicks.length * 0.1);

  return {
    source: 'behavioral:click_agent',
    weight: 0.9,
    confidence,
    value: {
      patternScore: Number(score.toFixed(3)),
      reasons: allReasons,
      clickCount: clicks.length,
      latestClick: clicks[latestIdx],
    },
    timestamp: Date.now(),
  };
}

export function analyzeBehavior(
  session: PhantomwallSession,
  config?: BehaviorConfig,
): ThreatSignal | null {
  const proofs = session.interactionProofs;
  if (proofs.length === 0) {
    return {
      source: 'behavioral:no_interaction',
      weight: 0.6,
      confidence: 0.5,
      value: { proofCount: 0 },
      timestamp: Date.now(),
    };
  }

  const state = getOrCreateState(session.id);
  ingestProofs(state, proofs);

  const scores: Array<{ name: string; score: number | null }> = [];

  scores.push({ name: 'scroll_physics', score: analyzeScrollPhysics(state) });
  scores.push({ name: 'mouse_kinematics', score: analyzeMouseKinematics(state) });
  scores.push({ name: 'timing_entropy', score: analyzeMultiResolutionEntropy(state) });

  if (state.clicks.size > 0) {
    const clickSig = analyzeClickAgent(state.clicks.toArray());
    if (clickSig) {
      scores.push({ name: 'click_agent', score: (clickSig.value as { patternScore: number }).patternScore });
    }
  }

  const validScores = scores.filter((s): s is { name: string; score: number } => s.score !== null);
  if (validScores.length === 0) return null;

  // Give strong click-agent detections priority instead of diluting them with normal scroll
  const clickEntry = validScores.find((s) => s.name === 'click_agent');
  let avg = validScores.reduce((sum, s) => sum + s.score, 0) / validScores.length;
  if (clickEntry && clickEntry.score > avg) {
    avg = clickEntry.score;
  }

  if (config?.routeSensitivity) {
    const sensitivity = Math.max(...Object.values(config.routeSensitivity), 1);
    avg = Math.min(1, avg * sensitivity);
  }

  if (avg < 0.15) return null;

  return {
    source: clickEntry && clickEntry.score >= 0.4 ? 'behavioral:click_agent' : 'behavioral:pattern_analysis',
    weight: clickEntry && clickEntry.score >= 0.4 ? 0.9 : 0.8,
    confidence: Math.min(0.95, Math.max(proofs.length / 50, clickEntry ? 0.85 : 0)),
    value: {
      patternScore: avg,
      breakdown: Object.fromEntries(validScores.map(s => [s.name, s.score])),
    },
    timestamp: Date.now(),
  };
}

function analyzeScrollPhysics(state: SessionState): number | null {
  if (state.scrolls.size < MIN_SCROLL_EVENTS) return null;

  const scrolls = state.scrolls.toArray();
  const velocities: Array<{ t: number; v: number }> = [];

  for (let i = 1; i < scrolls.length; i++) {
    const dt = (scrolls[i]!.timestamp - scrolls[i - 1]!.timestamp) / 1000;
    if (dt <= 0) continue;
    const dy = Math.abs(scrolls[i]!.y - scrolls[i - 1]!.y);
    velocities.push({ t: scrolls[i]!.timestamp - scrolls[0]!.timestamp, v: dy / dt });
  }

  if (velocities.length < 4) return null;

  const segments = extractDecelerationSegments(velocities);
  if (segments.length === 0) return 0.5;

  let totalR2 = 0;
  for (const seg of segments) {
    totalR2 += fitExponentialDecay(seg);
  }
  const avgR2 = totalR2 / segments.length;

  if (avgR2 > 0.7) return 0;
  if (avgR2 < 0.1) return 0.8;
  return 0.8 * (1 - avgR2);
}

interface VelocityPoint {
  t: number;
  v: number;
}

function extractDecelerationSegments(velocities: VelocityPoint[]): VelocityPoint[][] {
  const segments: VelocityPoint[][] = [];
  let current: VelocityPoint[] = [];

  for (let i = 0; i < velocities.length; i++) {
    if (velocities[i]!.v > 0) {
      current.push(velocities[i]!);
    }
    if (
      (i === velocities.length - 1 || velocities[i]!.v === 0) &&
      current.length >= 3
    ) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length >= 3) segments.push(current);
  return segments;
}

function fitExponentialDecay(points: VelocityPoint[]): number {
  if (points.length < 3) return 0;

  const v0 = points[0]!.v;
  if (v0 <= 0) return 0;

  const lnValues: Array<{ t: number; lnV: number }> = [];
  const t0 = points[0]!.t;
  for (const p of points) {
    if (p.v > 0) {
      lnValues.push({ t: (p.t - t0) / 1000, lnV: Math.log(p.v) });
    }
  }

  if (lnValues.length < 3) return 0;

  let sumT = 0, sumLn = 0, sumTLn = 0, sumT2 = 0;
  const n = lnValues.length;
  for (const { t, lnV } of lnValues) {
    sumT += t;
    sumLn += lnV;
    sumTLn += t * lnV;
    sumT2 += t * t;
  }

  const denom = n * sumT2 - sumT * sumT;
  if (Math.abs(denom) < 1e-10) return 0;

  const slope = (n * sumTLn - sumT * sumLn) / denom;
  const intercept = (sumLn - slope * sumT) / n;

  let ssRes = 0, ssTot = 0;
  const meanLn = sumLn / n;
  for (const { t, lnV } of lnValues) {
    const predicted = intercept + slope * t;
    ssRes += (lnV - predicted) ** 2;
    ssTot += (lnV - meanLn) ** 2;
  }

  if (ssTot < 1e-10) return 0;
  const r2 = Math.max(0, 1 - ssRes / ssTot);

  const k = -slope;
  if (k < 0.5 || k > 20) return r2 * 0.5;

  return r2;
}

function analyzeMouseKinematics(state: SessionState): number | null {
  if (state.mouse.size < MIN_MOUSE_EVENTS) return null;

  const points = state.mouse.toArray();
  const angularVelocities: number[] = [];
  const deviations: number[] = [];

  for (let i = 2; i < points.length; i++) {
    const p0 = points[i - 2]!;
    const p1 = points[i - 1]!;
    const p2 = points[i]!;

    const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const a2 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    let dAngle = a2 - a1;
    if (dAngle > Math.PI) dAngle -= 2 * Math.PI;
    if (dAngle < -Math.PI) dAngle += 2 * Math.PI;

    const dt = (p2.timestamp - p0.timestamp) / 1000;
    if (dt > 0) {
      angularVelocities.push(Math.abs(dAngle) / dt);
    }
  }

  const bursts = extractMovementBursts(points);
  for (const burst of bursts) {
    if (burst.length < 3) continue;
    const start = burst[0]!;
    const end = burst[burst.length - 1]!;
    const lineLen = Math.sqrt((end.x - start.x) ** 2 + (end.y - start.y) ** 2);
    if (lineLen < 5) continue;

    let maxDev = 0;
    for (let i = 1; i < burst.length - 1; i++) {
      const p = burst[i]!;
      const dev = pointToLineDistance(p.x, p.y, start.x, start.y, end.x, end.y);
      if (dev > maxDev) maxDev = dev;
    }
    deviations.push(maxDev / lineLen);
  }

  let score = 0;

  if (angularVelocities.length > 0) {
    const stdDeg = stddev(angularVelocities) * (180 / Math.PI);
    if (stdDeg < 5) score += 0.4;
    else if (stdDeg > 45) score += 0.25;
  }

  if (deviations.length > 0) {
    const avgDev = deviations.reduce((a, b) => a + b, 0) / deviations.length;
    if (avgDev < 0.01) score += 0.4;
    else if (avgDev > 0.5) score += 0.15;
  }

  return Math.min(1, score);
}

interface Point2D {
  timestamp: number;
  x: number;
  y: number;
}

function extractMovementBursts(points: Point2D[]): Point2D[][] {
  const bursts: Point2D[][] = [];
  let current: Point2D[] = [points[0]!];
  const PAUSE_THRESHOLD_MS = 200;

  for (let i = 1; i < points.length; i++) {
    if (points[i]!.timestamp - points[i - 1]!.timestamp > PAUSE_THRESHOLD_MS) {
      if (current.length >= 3) bursts.push(current);
      current = [];
    }
    current.push(points[i]!);
  }
  if (current.length >= 3) bursts.push(current);
  return bursts;
}

function pointToLineDistance(
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.sqrt((px - x1) ** 2 + (py - y1) ** 2);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.sqrt((px - projX) ** 2 + (py - projY) ** 2);
}

function analyzeMultiResolutionEntropy(state: SessionState): number | null {
  if (state.events.size < 10) return null;

  const timestamps = state.events.toArray();

  const e10ms = bucketEntropy(timestamps, 10);
  const e100ms = bucketEntropy(timestamps, 100);
  const e1s = bucketEntropy(timestamps, 1000);

  const combined = e10ms * 0.5 + e100ms * 0.3 + e1s * 0.2;

  if (combined < 1.0) return 0.8;
  if (combined < 2.0) return 0.5;
  if (combined > 6.0) return 0.3;
  return 0;
}

function bucketEntropy(timestamps: number[], resolution: number): number {
  if (timestamps.length < 2) return 0;

  const min = timestamps[0]!;
  const buckets = new Map<number, number>();
  for (const ts of timestamps) {
    const bucket = Math.floor((ts - min) / resolution);
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }

  let entropy = 0;
  const total = timestamps.length;
  for (const count of buckets.values()) {
    const p = count / total;
    if (p > 0) entropy -= p * Math.log2(p);
  }
  return entropy;
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function cleanupBehaviorSession(sessionId: string): void {
  sessionStates.delete(sessionId);
}
