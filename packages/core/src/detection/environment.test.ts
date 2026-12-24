import { describe, it, expect } from 'vitest';
import { evaluateBrowserEnvironment, analyzeBrowserEnvironment, type BrowserEnvReport } from './environment';

const cleanChrome: BrowserEnvReport = {
  webdriver: false,
  webglRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)',
  webglVendor: 'Google Inc. (NVIDIA)',
  automationGlobals: [],
  chromeObjectPresent: true,
  claimsChrome: true,
  languagesCount: 2,
  outerWidth: 1440,
  outerHeight: 900,
  cdpRuntimeLeak: false,
  permissionsMismatch: false,
};

describe('Browser Environment / Stealth Headless Analyzer', () => {
  it('scores a normal desktop GPU Chrome session as clean', () => {
    const res = evaluateBrowserEnvironment(cleanChrome);
    expect(res.score).toBe(0);
    expect(res.reasons).toEqual([]);
    expect(analyzeBrowserEnvironment(cleanChrome)).toBeNull();
  });

  it('catches SwiftShader headless cloud browsers even when webdriver is patched', () => {
    const stealth: BrowserEnvReport = {
      ...cleanChrome,
      webglRenderer: 'Google Inc. (Google) ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
      cdpRuntimeLeak: true,
    };
    const sig = analyzeBrowserEnvironment(stealth);
    expect(sig).not.toBeNull();
    expect(sig!.source).toBe('env:stealth_headless');
    const val = sig!.value as { patternScore: number; reasons: string[] };
    expect(val.patternScore).toBe(1);
    expect(val.reasons).toContain('software_webgl_renderer');
    expect(val.reasons).toContain('cdp_runtime_leak');
  });

  it('catches cdc_* automation globals and zero window dimensions', () => {
    const sel: BrowserEnvReport = {
      ...cleanChrome,
      automationGlobals: ['cdc_adoQpoasnfa76pfcZLmcfl_Array'],
      outerWidth: 0,
      outerHeight: 0,
      languagesCount: 0,
    };
    const res = evaluateBrowserEnvironment(sel);
    expect(res.score).toBe(1);
    expect(res.reasons).toContain('automation_global_artifact');
    expect(res.reasons).toContain('zero_window_dimensions');
    expect(res.reasons).toContain('empty_navigator_languages');
  });
});
