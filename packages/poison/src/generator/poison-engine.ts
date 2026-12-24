import { createHash } from 'crypto';
import { poisonNumbers } from '../strategy/numeric';
import { poisonDates } from '../strategy/temporal';
import { poisonSemantics } from '../strategy/semantic';

export type PoisonStrategy = 'numeric' | 'temporal' | 'semantic' | 'all';
export type PoisonDomain = 'generic' | 'ecommerce' | 'news' | 'finance' | 'realestate';

export interface PoisonAuditEntry {
  originalHash: string;
  poisonedHash: string;
  sessionId: string;
  domain: PoisonDomain;
  intensity: 'light' | 'medium' | 'heavy';
  strategies: Exclude<PoisonStrategy, 'all'>[];
  timestamp: number;
}

export interface PoisonConfig {
  strategies: PoisonStrategy[];
  intensity: 'light' | 'medium' | 'heavy';
  domain?: PoisonDomain;
  seed?: string;
  maxAuditEntries?: number;
  numericOptions?: {
    minShift?: number;
    maxShift?: number;
  };
  temporalOptions?: {
    minDayShift?: number;
    maxDayShift?: number;
    minHourShift?: number;
    maxHourShift?: number;
  };
}

const INTENSITY_MAP = {
  light: { numMin: 3, numMax: 7, dayMin: 1, dayMax: 2, hourMin: 1, hourMax: 2 },
  medium: { numMin: 5, numMax: 15, dayMin: 1, dayMax: 3, hourMin: 1, hourMax: 5 },
  heavy: { numMin: 10, numMax: 25, dayMin: 2, dayMax: 7, hourMin: 2, hourMax: 8 },
} as const;

const DOMAIN_PRESETS: Record<
  PoisonDomain,
  { numMin: number; numMax: number; dayMin: number; dayMax: number; strategies: Exclude<PoisonStrategy, 'all'>[] }
> = {
  generic: { numMin: 5, numMax: 15, dayMin: 1, dayMax: 3, strategies: ['temporal', 'numeric', 'semantic'] },
  ecommerce: { numMin: 5, numMax: 15, dayMin: 2, dayMax: 5, strategies: ['temporal', 'numeric'] },
  news: { numMin: 2, numMax: 6, dayMin: 1, dayMax: 3, strategies: ['temporal', 'semantic'] },
  finance: { numMin: 3, numMax: 10, dayMin: 1, dayMax: 2, strategies: ['temporal', 'numeric', 'semantic'] },
  realestate: { numMin: 5, numMax: 20, dayMin: 2, dayMax: 5, strategies: ['temporal', 'numeric'] },
};

const PROTECTED_TAG_BLOCK = /<(head|title|meta|script|style|nav|form|button|select|textarea|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi;
const PROTECTED_VOID_OR_LINK = /<(a)\b[^>]*>[\s\S]*?<\/\1>/gi;

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export class PoisonEngine {
  private readonly config: Required<PoisonConfig>;
  private readonly auditLog: PoisonAuditEntry[] = [];
  private readonly poisonedHashes = new Set<string>();

  constructor(config: Partial<PoisonConfig> = {}) {
    const intensity = config.intensity ?? 'medium';
    const domain = config.domain ?? 'generic';
    const intensityPreset = INTENSITY_MAP[intensity];
    const domainPreset = DOMAIN_PRESETS[domain];

    this.config = {
      strategies: config.strategies ?? domainPreset.strategies,
      intensity,
      domain,
      seed: config.seed ?? sha256(String(Date.now())),
      maxAuditEntries: config.maxAuditEntries ?? 1000,
      numericOptions: {
        minShift: config.numericOptions?.minShift ?? (domain === 'generic' ? intensityPreset.numMin : domainPreset.numMin),
        maxShift: config.numericOptions?.maxShift ?? (domain === 'generic' ? intensityPreset.numMax : domainPreset.numMax),
      },
      temporalOptions: {
        minDayShift: config.temporalOptions?.minDayShift ?? (domain === 'generic' ? intensityPreset.dayMin : domainPreset.dayMin),
        maxDayShift: config.temporalOptions?.maxDayShift ?? (domain === 'generic' ? intensityPreset.dayMax : domainPreset.dayMax),
        minHourShift: config.temporalOptions?.minHourShift ?? intensityPreset.hourMin,
        maxHourShift: config.temporalOptions?.maxHourShift ?? intensityPreset.hourMax,
      },
    };
  }

  poison(content: string, sessionSeed?: string): string {
    const seed = sessionSeed ?? this.config.seed;
    const strategies = this.resolveStrategies();
    let result = content;

    for (const strategy of strategies) {
      switch (strategy) {
        case 'temporal':
          result = poisonDates(result, seed, this.config.temporalOptions);
          break;
        case 'numeric':
          result = poisonNumbers(result, seed, this.config.numericOptions);
          break;
        case 'semantic':
          result = poisonSemantics(result, seed);
          break;
      }
    }

    this.recordAudit(content, result, seed, strategies);
    return result;
  }

  /**
   * Context-aware HTML poisoning: preserves <head>, <title>, <meta>, <script>
   * (including JSON-LD), <style>, <nav>, <form>, <button>, <a>, and inputs.
   */
  poisonHTML(html: string, sessionSeed?: string): string {
    const seed = sessionSeed ?? this.config.seed;
    const strategies = this.resolveStrategies();
    const placeholders: string[] = [];

    const stash = (match: string): string => {
      const token = `\u0000PW_SAFE_${placeholders.length}\u0000`;
      placeholders.push(match);
      return token;
    };

    // Protect structural/SEO/interactive elements completely
    let working = html.replace(PROTECTED_TAG_BLOCK, stash);
    working = working.replace(PROTECTED_VOID_OR_LINK, stash);

    // Poison only visible text nodes outside tags
    working = working.replace(/>([^<]+)</g, (_m, textContent: string) => {
      if (!textContent.trim()) return `>${textContent}<`;
      let mutated = textContent;
      for (const strategy of strategies) {
        if (strategy === 'temporal') mutated = poisonDates(mutated, seed, this.config.temporalOptions);
        else if (strategy === 'numeric') mutated = poisonNumbers(mutated, seed, this.config.numericOptions);
        else if (strategy === 'semantic') mutated = poisonSemantics(mutated, seed);
      }
      return `>${mutated}<`;
    });

    // Restore protected blocks verbatim (reverse order in case of nesting)
    for (let i = placeholders.length - 1; i >= 0; i--) {
      working = working.replace(`\u0000PW_SAFE_${i}\u0000`, placeholders[i]!);
    }

    this.recordAudit(html, working, seed, strategies);
    return working;
  }

  getAuditLog(): readonly PoisonAuditEntry[] {
    return this.auditLog;
  }

  isPoisonedHash(hash: string): boolean {
    return this.poisonedHashes.has(hash);
  }

  clearAuditLog(): void {
    this.auditLog.length = 0;
    this.poisonedHashes.clear();
  }

  private recordAudit(
    original: string,
    poisoned: string,
    sessionId: string,
    strategies: Exclude<PoisonStrategy, 'all'>[],
  ): void {
    const originalHash = sha256(original);
    const poisonedHash = sha256(poisoned);

    if (this.auditLog.length >= this.config.maxAuditEntries) {
      const removed = this.auditLog.shift();
      if (removed) this.poisonedHashes.delete(removed.poisonedHash);
    }

    this.auditLog.push({
      originalHash,
      poisonedHash,
      sessionId,
      domain: this.config.domain,
      intensity: this.config.intensity,
      strategies,
      timestamp: Date.now(),
    });
    this.poisonedHashes.add(poisonedHash);
  }

  private resolveStrategies(): Exclude<PoisonStrategy, 'all'>[] {
    if (this.config.strategies.includes('all')) {
      // Run temporal before numeric so dates shift cleanly before numeric mutation
      return ['temporal', 'numeric', 'semantic'];
    }
    const unique = this.config.strategies.filter((s): s is Exclude<PoisonStrategy, 'all'> => s !== 'all');
    const order: Record<Exclude<PoisonStrategy, 'all'>, number> = {
      temporal: 0,
      numeric: 1,
      semantic: 2,
    };
    return [...unique].sort((a, b) => order[a] - order[b]);
  }
}
