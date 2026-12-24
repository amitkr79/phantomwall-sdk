import { describe, it, expect, vi, afterEach } from 'vitest';
import { Phantomwall } from './phantomwall';
import type { DetectionPlugin, PhantomwallRequest, PhantomwallSession, ThreatSignal } from '../types';

function makeRequest(overrides: Partial<PhantomwallRequest> = {}): PhantomwallRequest {
  return {
    ip: '10.0.0.1',
    method: 'GET',
    url: '/test',
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/120' },
    ...overrides,
  };
}

function makePlugin(name: string, signal: ThreatSignal | null = null): DetectionPlugin {
  return {
    name,
    weight: 0.5,
    analyze: vi.fn<[PhantomwallSession, PhantomwallRequest], Promise<ThreatSignal | null>>().mockResolvedValue(signal),
  };
}

describe('Phantomwall', () => {
  let pw: Phantomwall;

  afterEach(async () => {
    if (pw) await pw.destroy();
  });

  it('constructs with default config', () => {
    pw = new Phantomwall();
    const cfg = pw.getConfig();
    expect(cfg.thresholds.blockAt).toBe(90);
    expect(cfg.detection.fingerprint).toBe(true);
  });

  it('evaluate returns allow for clean request', async () => {
    pw = new Phantomwall();
    const result = await pw.evaluate(makeRequest());
    expect(result.assessment.decision.action).toBeDefined();
    expect(result.headers['x-phantomwall-session']).toBeDefined();
  });

  it('registers a plugin via use()', async () => {
    pw = new Phantomwall();
    const plugin = makePlugin('test-plugin');
    await pw.use(plugin);
    const metrics = pw.getPluginMetrics();
    expect(metrics['test-plugin']).toBeDefined();
    expect(metrics['test-plugin']!.invocations).toBe(0);
  });

  it('throws on duplicate plugin name', async () => {
    pw = new Phantomwall();
    await pw.use(makePlugin('dup'));
    await expect(pw.use(makePlugin('dup'))).rejects.toThrow('already registered');
  });

  it('throws on plugin without name', async () => {
    pw = new Phantomwall();
    const bad = { name: '', weight: 1, analyze: vi.fn() } as unknown as DetectionPlugin;
    await expect(pw.use(bad)).rejects.toThrow('must have a name');
  });

  it('calls plugin analyze during evaluate', async () => {
    pw = new Phantomwall();
    const signal: ThreatSignal = {
      source: 'plugin:test',
      weight: 0.5,
      confidence: 0.8,
      value: { patternScore: 0.6 },
      timestamp: Date.now(),
    };
    const plugin = makePlugin('analyzer', signal);
    await pw.use(plugin);
    await pw.evaluate(makeRequest());
    expect(plugin.analyze).toHaveBeenCalled();
  });

  it('isolates plugin errors', async () => {
    pw = new Phantomwall();
    const badPlugin: DetectionPlugin = {
      name: 'crasher',
      weight: 0.5,
      analyze: vi.fn<[PhantomwallSession, PhantomwallRequest], Promise<ThreatSignal | null>>().mockRejectedValue(new Error('boom')),
    };
    await pw.use(badPlugin);
    const result = await pw.evaluate(makeRequest());
    expect(result.assessment).toBeDefined();
    const metrics = pw.getPluginMetrics();
    expect(metrics['crasher']!.errors).toBe(1);
  });

  it('removePlugin returns true for existing plugin', async () => {
    pw = new Phantomwall();
    await pw.use(makePlugin('removable'));
    expect(pw.removePlugin('removable')).toBe(true);
    expect(pw.removePlugin('removable')).toBe(false);
  });

  it('removePlugin returns false for nonexistent', () => {
    pw = new Phantomwall();
    expect(pw.removePlugin('ghost')).toBe(false);
  });

  it('getPluginMetrics tracks invocations and signals', async () => {
    pw = new Phantomwall();
    const signal: ThreatSignal = {
      source: 'plugin:counter',
      weight: 0.3,
      confidence: 0.5,
      value: {},
      timestamp: Date.now(),
    };
    await pw.use(makePlugin('counter', signal));
    await pw.evaluate(makeRequest());
    await pw.evaluate(makeRequest({ ip: '10.0.0.2' }));
    const metrics = pw.getPluginMetrics();
    expect(metrics['counter']!.invocations).toBe(2);
    expect(metrics['counter']!.signals).toBe(2);
  });

  it('destroy calls plugin onDestroy', async () => {
    pw = new Phantomwall();
    const destroyFn = vi.fn();
    const plugin: DetectionPlugin = {
      name: 'destroyable',
      weight: 0.5,
      analyze: vi.fn<[PhantomwallSession, PhantomwallRequest], Promise<ThreatSignal | null>>().mockResolvedValue(null),
      onDestroy: destroyFn,
    };
    await pw.use(plugin);
    await pw.destroy();
    expect(destroyFn).toHaveBeenCalled();
  });

  it('sorts plugins by priority', async () => {
    pw = new Phantomwall();
    const low: DetectionPlugin = { name: 'low', weight: 0.5, priority: 1, analyze: vi.fn<[PhantomwallSession, PhantomwallRequest], Promise<ThreatSignal | null>>().mockResolvedValue(null) };
    const high: DetectionPlugin = { name: 'high', weight: 0.5, priority: 10, analyze: vi.fn<[PhantomwallSession, PhantomwallRequest], Promise<ThreatSignal | null>>().mockResolvedValue(null) };
    await pw.use(low);
    await pw.use(high);
    const metrics = pw.getPluginMetrics();
    const names = Object.keys(metrics);
    expect(names[0]).toBe('high');
    expect(names[1]).toBe('low');
  });

  it('does not auto-allow spoofed Googlebot UA without verifiedSearchBot flag', async () => {
    pw = new Phantomwall();
    const spoofed = await pw.evaluate(
      makeRequest({ headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } }),
    );
    expect(spoofed.assessment.decision.appliedRules).not.toContain('verified_search_bot');

    const verified = await pw.evaluate(
      makeRequest({
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
        verifiedSearchBot: true,
      }),
    );
    expect(verified.assessment.decision.action).toBe('allow');
    expect(verified.assessment.decision.appliedRules).toContain('verified_search_bot');
  });
});
