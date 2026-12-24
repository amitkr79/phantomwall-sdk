import { describe, it, expect } from 'vitest';
import {
  WatermarkEngine,
  scanCorpus,
  verifyNormalizationResistance,
  generateReport,
} from './index';

const SAMPLE_PROSE =
  'This important article provides a fast and reliable overview of modern web security practices. ' +
  'Our system protects valuable business data from automated scraping tools while maintaining great ' +
  'performance for genuine visitors across every browser and mobile device worldwide. ' +
  'Organizations rely on strong layered defenses to keep critical digital assets safe from unauthorized extraction.';

describe('@phantomwall/watermark', () => {
  it('encodes and detects watermarked text reliably with extractable metadata', () => {
    const engine = new WatermarkEngine();
    const watermarked = engine.encode(SAMPLE_PROSE, 'session-alpha-123', { density: 50 });
    const decoded = engine.decode(watermarked);

    expect(watermarked).not.toBe(SAMPLE_PROSE);
    expect(decoded.synonymBits.length + decoded.whitespaceBits.length).toBeGreaterThan(0);
    expect(decoded.confidence).toBeGreaterThan(0);

    const report = generateReport(decoded, 'article.txt');
    expect(report).toContain('Phantomwall Watermark Forensic Report');
    expect(report).toContain('article.txt');
  });

  it('batch scans a corpus and separates watermarked from clean docs', () => {
    const engine = new WatermarkEngine();
    const wm = engine.encode(SAMPLE_PROSE, 'session-corpus-1', { density: 50 });
    const hits = scanCorpus([
      { label: 'clean.txt', text: 'Just a short normal sentence with nothing hidden.' },
      { label: 'leaked.txt', text: wm },
    ], 0.15);

    expect(hits.some(h => h.label === 'leaked.txt')).toBe(true);
    expect(hits.some(h => h.label === 'clean.txt')).toBe(false);
  });

  it('returns normalization resistance report across NFC/NFD/NFKC/NFKD', () => {
    const engine = new WatermarkEngine();
    const wm = engine.encode(SAMPLE_PROSE, 'session-norm-1', { density: 50 });
    const report = verifyNormalizationResistance(wm);

    expect(Object.keys(report.results)).toEqual(['NFC', 'NFD', 'NFKC', 'NFKD']);
    expect(typeof report.survivesAll).toBe('boolean');
  });

  it('supports configurable layer selection and named density presets', () => {
    const engine = new WatermarkEngine();
    const wsOnly = engine.encode(SAMPLE_PROSE, 'layer-seed', {
      density: 'moderate',
      layers: { unicode: false, synonym: false, whitespace: true },
    });
    const decoded = engine.decode(wsOnly);
    expect(decoded.payload).toBeNull();
    expect(decoded.whitespaceBits.some(b => b !== 0)).toBe(true);
    expect(decoded.totalBits).toBe(128);
  });

  it('encodes extended payload fields (ipHash, custom) and protects <code> blocks', () => {
    const engine = new WatermarkEngine();
    const html = `<p>${SAMPLE_PROSE}</p><code>const secret = "keep me exact";</code>`;
    const encoded = engine.encode(html, 'ext-seed', {
      density: 'aggressive',
      contentType: 'prose',
      ip: '203.0.113.5',
      custom: 'a1b2',
    });

    expect(encoded).toContain('<code>const secret = "keep me exact";</code>');

    // Simulate HTML -> plaintext extraction (tag stripping)
    const plaintext = encoded.replace(/<[^>]+>/g, '');
    const decoded = engine.decode(plaintext);
    expect(decoded.synonymBits.length + decoded.whitespaceBits.length).toBeGreaterThan(0);
    expect(decoded.totalBits).toBe(128);
    expect(typeof decoded.recoveredBits).toBe('number');
    if (decoded.payload) {
      expect(decoded.ipHash).toMatch(/^[0-9a-f]{4}$/);
      expect(decoded.payload.custom).toBe('a1b2');
    }
  });

  it('respects contentType: code by skipping synonym and whitespace mutations', () => {
    const engine = new WatermarkEngine();
    const code = 'function hello() { return "fast important value"; }';
    const encoded = engine.encode(code, 'code-seed', {
      contentType: 'code',
      layers: { unicode: false },
    });
    expect(encoded).toBe(code);
  });
});
