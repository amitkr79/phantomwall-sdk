import { describe, it, expect } from 'vitest';
import { evaluateClickEvent, analyzeClickAgent, analyzeBehavior } from './behavioral';
import type { ClickProofData, PhantomwallSession } from '../types';

function makeSession(clicks: ClickProofData[]): PhantomwallSession {
  return {
    id: `click-test-${Math.random().toString(36).slice(2)}`,
    ip: '127.0.0.1',
    userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
    startedAt: Date.now(),
    lastActivityAt: Date.now(),
    requestCount: 1,
    score: 0,
    signals: [],
    interactionProofs: clicks.map((data, i) => ({
      type: 'click',
      timestamp: Date.now() + i * 200,
      data,
      hash: `h${i}`,
    })),
    shapeshiftSeed: 'seed',
    watermarkSeed: 'wm',
  };
}

describe('Click-Agent Analyzer', () => {
  it('allows a normal human mouse click', () => {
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
    };
    const res = evaluateClickEvent(humanClick);
    expect(res.score).toBe(0);
    expect(res.reasons).toEqual([]);
    expect(analyzeClickAgent([humanClick])).toBeNull();
  });

  it('catches synthetic JS .click() calls immediately', () => {
    const synthetic: ClickProofData = {
      isTrusted: false,
      x: 0,
      y: 0,
      trailCount: 0,
      centerOffsetPx: 0,
      dwellMs: -1,
      hadPointerDown: false,
      hadMouseDown: false,
      pointerType: '',
    };
    const sig = analyzeClickAgent([synthetic]);
    expect(sig).not.toBeNull();
    expect(sig!.source).toBe('behavioral:click_agent');
    expect(sig!.confidence).toBeGreaterThanOrEqual(0.9);
    const val = sig!.value as { patternScore: number; reasons: string[] };
    expect(val.patternScore).toBe(1);
    expect(val.reasons).toContain('untrusted_synthetic_click');
    expect(val.reasons).toContain('missing_pointer_sequence');
    expect(val.reasons).toContain('teleport_click_no_trail');
  });

  it('flags stealth trusted CDP / AI-agent clicks with zero trail, instant dwell, and dead-center coords', () => {
    const agentClick: ClickProofData = {
      isTrusted: true,
      x: 200,
      y: 100,
      trailCount: 0,
      centerOffsetPx: 0.4,
      dwellMs: 4,
      hadPointerDown: true,
      hadMouseDown: true,
      pointerType: 'mouse',
    };
    const sig = analyzeBehavior(makeSession([agentClick]));
    expect(sig).not.toBeNull();
    expect(sig!.source).toBe('behavioral:click_agent');
    const val = sig!.value as { patternScore: number };
    expect(val.patternScore).toBeGreaterThanOrEqual(0.9);
  });

  it('does not falsely flag legitimate mobile touch taps with no mouse trail', () => {
    const touchTap: ClickProofData = {
      isTrusted: true,
      x: 195,
      y: 410,
      trailCount: 0,
      centerOffsetPx: 9.2,
      dwellMs: 65,
      hadPointerDown: true,
      hadMouseDown: true,
      pointerType: 'touch',
    };
    expect(evaluateClickEvent(touchTap).score).toBe(0);
    expect(analyzeClickAgent([touchTap])).toBeNull();
  });

  it('flags instant post-load clicks, CDP integer-only coords, and missing scroll on below-fold targets', () => {
    const cdpClick: ClickProofData = {
      isTrusted: true,
      x: 240,
      y: 920,
      trailCount: 8,
      centerOffsetPx: 6,
      dwellMs: 42,
      hadPointerDown: true,
      hadMouseDown: true,
      pointerType: 'mouse',
      timeSinceLoadMs: 180,
      integerCoordsRatio: 1.0,
      belowFold: true,
      scrolledBeforeClick: false,
    };
    const res = evaluateClickEvent(cdpClick);
    expect(res.reasons).toContain('instant_post_load_click');
    expect(res.reasons).toContain('integer_only_pointer_coords');
    expect(res.reasons).toContain('no_scroll_before_below_fold_click');
    expect(res.score).toBeGreaterThanOrEqual(0.75);
  });
});
