import type { ThreatSignal } from '../types';

export interface BrowserEnvReport {
  webdriver: boolean;
  webglRenderer: string;
  webglVendor?: string;
  automationGlobals: string[];
  chromeObjectPresent: boolean;
  claimsChrome: boolean;
  languagesCount: number;
  outerWidth: number;
  outerHeight: number;
  cdpRuntimeLeak: boolean;
  permissionsMismatch: boolean;
  tamperedApis?: string[];
  nonNativePrototypes?: number;
}

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|mesa offscreen|software rasterizer|virtualbox|vmware/i;

/**
 * Pure, privacy-safe browser environment evaluator targeting Tier 2–3 stealth headless
 * browsers (playwright-extra/stealth, undetected-chromedriver, Browserbase, Puppeteer).
 * Intentionally avoids AudioContext hashing, heavy canvas fingerprinting, and accessibility flags.
 */
export function evaluateBrowserEnvironment(env: BrowserEnvReport): {
  score: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];

  if (env.webdriver) {
    score += 0.80;
    reasons.push('webdriver_flag');
  }

  if (env.webglRenderer && SOFTWARE_RENDERER_RE.test(env.webglRenderer)) {
    score += 0.55;
    reasons.push('software_webgl_renderer');
  }

  if (Array.isArray(env.automationGlobals) && env.automationGlobals.length > 0) {
    score += 0.75;
    reasons.push('automation_global_artifact');
  }

  if (env.claimsChrome && !env.chromeObjectPresent) {
    score += 0.30;
    reasons.push('missing_chrome_runtime_object');
  }

  if (typeof env.languagesCount === 'number' && env.languagesCount === 0) {
    score += 0.35;
    reasons.push('empty_navigator_languages');
  }

  if (env.outerWidth === 0 || env.outerHeight === 0) {
    score += 0.40;
    reasons.push('zero_window_dimensions');
  }

  if (env.cdpRuntimeLeak) {
    score += 0.50;
    reasons.push('cdp_runtime_leak');
  }

  if (env.permissionsMismatch) {
    score += 0.20;
    reasons.push('permissions_state_mismatch');
  }

  if (Array.isArray(env.tamperedApis) && env.tamperedApis.length > 0) {
    score += 0.65;
    reasons.push('prototype_tampering_detected');
  }

  if (typeof env.nonNativePrototypes === 'number' && env.nonNativePrototypes >= 2) {
    score += 0.40;
    reasons.push('non_native_prototype_hooks');
  }

  return { score: Math.min(1, Number(score.toFixed(3))), reasons };
}

export function analyzeBrowserEnvironment(env: BrowserEnvReport): ThreatSignal | null {
  const { score, reasons } = evaluateBrowserEnvironment(env);
  if (score < 0.2) return null;

  return {
    source: 'env:stealth_headless',
    weight: 0.95,
    confidence: score >= 0.75 ? 0.95 : 0.80,
    value: {
      patternScore: score,
      reasons,
      webglRenderer: env.webglRenderer,
    },
    timestamp: Date.now(),
  };
}
