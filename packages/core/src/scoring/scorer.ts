import type {
  ThreatSignal,
  ThreatLevel,
  ThreatAssessment,
  PhantomwallDecision,
  PhantomwallAction,
  PhantomwallConfig,
  PhantomwallSession,
  BotCategory,
} from '../types';

export function computeThreatScore(signals: ThreatSignal[]): number {
  if (signals.length === 0) return 0;

  let weightedSum = 0;
  let totalWeight = 0;

  for (const signal of signals) {
    const effectiveWeight = signal.weight * signal.confidence;
    const signalScore = extractSignalScore(signal);
    weightedSum += signalScore * effectiveWeight;
    totalWeight += effectiveWeight;
  }

  if (totalWeight === 0) return 0;

  const baseScore = (weightedSum / totalWeight) * 100;
  const countMultiplier = Math.min(1.3, 1 + (signals.length - 1) * 0.1);

  return Math.min(100, Math.round(baseScore * countMultiplier));
}

function extractSignalScore(signal: ThreatSignal): number {
  if (typeof signal.value === 'object' && signal.value !== null) {
    const v = signal.value as Record<string, unknown>;
    if (typeof v.patternScore === 'number') return v.patternScore;
    if (typeof v.score === 'number') return v.score;
    if (typeof v.anomalyScore === 'number') return v.anomalyScore;
  }
  return signal.weight;
}

export function classifyThreat(score: number): ThreatLevel {
  if (score >= 90) return 'critical';
  if (score >= 70) return 'high';
  if (score >= 45) return 'medium';
  if (score >= 20) return 'low';
  return 'none';
}

const CATEGORY_SIGNAL_MAP: Record<string, BotCategory> = {
  'fingerprint:known_ai_bot': 'ai_scraper',
  'fingerprint:ai_scraper': 'ai_scraper',
  'fingerprint:headless_browser': 'headless_browser',
  'fingerprint:curl_like': 'curl_like',
  'fingerprint:distributed_bot': 'distributed_bot',
  'fingerprint:search_engine': 'search_engine',
  'tls:known_bot': 'headless_browser',
  'tls:anomaly': 'unknown',
  'rate:excessive': 'distributed_bot',
  'behavioral:bot_pattern': 'headless_browser',
};

const CATEGORY_PRIORITY: BotCategory[] = [
  'ai_scraper',
  'headless_browser',
  'distributed_bot',
  'curl_like',
  'search_engine',
  'unknown',
  'human',
];

export function classifyCategory(signals: ThreatSignal[], score: number): BotCategory {
  if (score < 10 && signals.length === 0) return 'human';

  const categoryCounts = new Map<BotCategory, number>();

  for (const signal of signals) {
    const directCategory = CATEGORY_SIGNAL_MAP[signal.source];
    if (directCategory) {
      categoryCounts.set(directCategory, (categoryCounts.get(directCategory) ?? 0) + signal.confidence);
    }

    if (typeof signal.value === 'object' && signal.value !== null) {
      const v = signal.value as Record<string, unknown>;
      if (typeof v.category === 'string' && isBotCategory(v.category)) {
        categoryCounts.set(v.category, (categoryCounts.get(v.category) ?? 0) + signal.confidence);
      }
    }
  }

  if (categoryCounts.size === 0) {
    return score >= 40 ? 'unknown' : 'human';
  }

  let bestCategory: BotCategory = 'unknown';
  let bestScore = -1;

  for (const cat of CATEGORY_PRIORITY) {
    const catScore = categoryCounts.get(cat);
    if (catScore !== undefined && catScore > bestScore) {
      bestScore = catScore;
      bestCategory = cat;
    }
  }

  return bestCategory;
}

function isBotCategory(value: string): value is BotCategory {
  return ['search_engine', 'ai_scraper', 'headless_browser', 'curl_like', 'distributed_bot', 'unknown', 'human'].includes(value);
}

export function makeDecision(
  score: number,
  config: PhantomwallConfig,
  session: PhantomwallSession,
  signals: ThreatSignal[],
): PhantomwallDecision {
  const { thresholds } = config;
  const appliedRules: string[] = [];
  let action: PhantomwallAction;
  let reason: string;

  if (session.score === 0 && signals.length === 0) {
    return {
      action: 'allow',
      reason: 'No threat signals detected',
      confidence: 0.95,
      appliedRules: ['clean_session'],
    };
  }

  if (score >= thresholds.blockAt) {
    action = 'block';
    reason = `Score ${score} exceeds block threshold ${thresholds.blockAt}`;
    appliedRules.push('threshold:block');
  } else if (score >= thresholds.poisonAt && config.protection.poisoning) {
    action = 'poison';
    reason = `Score ${score} exceeds poison threshold — serving adversarial content`;
    appliedRules.push('threshold:poison');
  } else if (score >= thresholds.degradeAt) {
    action = 'degrade';
    reason = `Score ${score} exceeds degrade threshold — switching to protected rendering`;
    appliedRules.push('threshold:degrade');
  } else if (score >= thresholds.challengeAt && config.protection.proofOfInteraction) {
    action = 'challenge';
    reason = `Score ${score} exceeds challenge threshold — requiring proof of interaction`;
    appliedRules.push('threshold:challenge');
  } else if (score >= 15) {
    action = 'monitor';
    reason = 'Low-level signals detected, monitoring session';
    appliedRules.push('low_signal:monitor');
  } else {
    action = 'allow';
    reason = 'Score below all thresholds';
    appliedRules.push('below_thresholds');
  }

  for (const signal of signals) {
    if (signal.source.includes('ai_bot') || signal.source.includes('ai_scraper')) {
      appliedRules.push('known_ai_bot_detected');
    }
    if (signal.source.includes('tls:known_bot')) {
      appliedRules.push('known_bot_tls_fingerprint');
    }
  }

  return {
    action,
    reason,
    confidence: Math.min(0.99, signals.length * 0.15 + 0.3),
    appliedRules,
  };
}

export function assessThreat(
  session: PhantomwallSession,
  signals: ThreatSignal[],
  config: PhantomwallConfig,
): ThreatAssessment {
  const score = computeThreatScore(signals);
  const level = classifyThreat(score);
  const category = classifyCategory(signals, score);
  const decision = makeDecision(score, config, session, signals);

  return {
    sessionId: session.id,
    score,
    level,
    category,
    signals,
    decision,
    assessedAt: Date.now(),
  };
}
