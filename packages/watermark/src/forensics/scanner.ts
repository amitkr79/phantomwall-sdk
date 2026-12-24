import { decodeWatermark, type DecodedWatermark } from '../dna/decoder';

export interface CorpusScanHit {
  index: number;
  label: string;
  sessionId: string | null;
  confidence: number;
  crcValid: boolean;
  decoded: DecodedWatermark;
}

export interface NormalizationReport {
  survivesAll: boolean;
  results: Record<'NFC' | 'NFD' | 'NFKC' | 'NFKD', boolean>;
}

/**
 * Scans a batch of documents (e.g. scraped corpus dumps) for invisible watermarks.
 */
export function scanCorpus(
  items: Array<string | { label: string; text: string }>,
  minConfidence = 0.3,
): CorpusScanHit[] {
  const hits: CorpusScanHit[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const text = typeof item === 'string' ? item : item.text;
    const label = typeof item === 'string' ? `doc-${i}` : item.label;
    const decoded = decodeWatermark(text);

    if (decoded.confidence >= minConfidence || decoded.payload !== null) {
      hits.push({
        index: i,
        label,
        sessionId: decoded.payload?.sessionId ?? null,
        confidence: decoded.confidence,
        crcValid: decoded.crcValid,
        decoded,
      });
    }
  }

  return hits;
}

/**
 * Verifies whether a watermarked string survives Unicode normalization forms.
 */
export function verifyNormalizationResistance(watermarkedText: string): NormalizationReport {
  const forms: Array<'NFC' | 'NFD' | 'NFKC' | 'NFKD'> = ['NFC', 'NFD', 'NFKC', 'NFKD'];
  const originalId = decodeWatermark(watermarkedText).payload?.sessionId ?? null;
  const results = { NFC: false, NFD: false, NFKC: false, NFKD: false };

  for (const form of forms) {
    const normalized = watermarkedText.normalize(form);
    const decoded = decodeWatermark(normalized);
    results[form] =
      originalId !== null
        ? decoded.payload?.sessionId === originalId
        : decoded.confidence > 0.3;
  }

  return {
    survivesAll: forms.every(f => results[f]),
    results,
  };
}

/**
 * Generates a human-readable forensic report for a decoded watermark.
 */
export function generateReport(decoded: DecodedWatermark, sourceLabel = 'unknown'): string {
  const lines = [
    '=== Phantomwall Watermark Forensic Report ===',
    `Source: ${sourceLabel}`,
    `Confidence: ${(decoded.confidence * 100).toFixed(1)}%`,
    `CRC Valid: ${decoded.crcValid ? 'YES' : 'NO'}`,
    `Redundancy Confidence: ${(decoded.redundancyConfidence * 100).toFixed(1)}%`,
    `Session ID: ${decoded.payload?.sessionId ?? 'UNRECOVERED'}`,
    `Timestamp: ${decoded.payload?.timestamp ? new Date(decoded.payload.timestamp).toISOString() : 'UNRECOVERED'}`,
    `Checksum: ${decoded.payload?.checksum ?? 'UNRECOVERED'}`,
    `Synonym Signals: ${decoded.synonymBits.length}`,
    `Whitespace Signals: ${decoded.whitespaceBits.length}`,
  ];
  return lines.join('\n');
}
