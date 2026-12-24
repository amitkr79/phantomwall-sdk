import { extractFromTextWithConfidence, stripZeroWidth } from '../unicode/steganography';
import type { DecodeResult } from '../unicode/steganography';
import { findSynonymEntry, identifySynonym } from '../synonym/dictionary';
import type { WatermarkPayload } from './encoder';

export interface DecodedWatermark {
  payload: WatermarkPayload | null;
  ipHash: string | null;
  recoveredBits: number;
  totalBits: number;
  synonymBits: number[];
  whitespaceBits: number[];
  confidence: number;
  crcValid: boolean;
  redundancyConfidence: number;
}

const SPACE_VARIANTS_DECODE: Record<string, number> = {
  ' ': 0,
  '\u2009': 1,
  '\u200A': 2,
  '\u2008': 3,
};

const EXTENDED_PAYLOAD_BITS = 128;

export function decodeWatermark(text: string): DecodedWatermark {
  const result: DecodedWatermark = {
    payload: null,
    ipHash: null,
    recoveredBits: 0,
    totalBits: EXTENDED_PAYLOAD_BITS,
    synonymBits: [],
    whitespaceBits: [],
    confidence: 0,
    crcValid: false,
    redundancyConfidence: 0,
  };

  // Layer 1: Extract zero-width payload with redundancy and CRC
  const extracted: DecodeResult = extractFromTextWithConfidence(text);
  result.crcValid = extracted.crcValid;
  result.redundancyConfidence = extracted.confidence;

  if (extracted.data) {
    result.recoveredBits = Math.min(
      EXTENDED_PAYLOAD_BITS,
      Math.round(extracted.confidence * EXTENDED_PAYLOAD_BITS),
    );
    try {
      const json = extracted.data.toString('utf-8').replace(/\0+$/, '');
      const parsed = JSON.parse(json) as Partial<WatermarkPayload>;
      if (parsed.sessionId && parsed.timestamp && parsed.checksum) {
        result.payload = parsed as WatermarkPayload;
        result.ipHash = parsed.ipHash ?? null;
        result.recoveredBits = extracted.crcValid
          ? EXTENDED_PAYLOAD_BITS
          : Math.max(result.recoveredBits, Math.round(EXTENDED_PAYLOAD_BITS * 0.75));
        result.confidence += extracted.crcValid ? 0.5 : 0.25;
      }
    } catch {
      if (extracted.confidence > 0.5) {
        result.confidence += 0.1;
      }
    }
  }

  // Layer 2: Extract synonym choices
  const cleanText = stripZeroWidth(text);
  const words = cleanText.match(/\b(\w+)\b/g) ?? [];
  for (const word of words) {
    const entry = findSynonymEntry(word);
    if (!entry) continue;
    const idx = identifySynonym(entry, word);
    if (idx !== null) {
      result.synonymBits.push(idx);
      result.confidence += 0.02;
    }
  }

  // Layer 3: Extract whitespace pattern
  for (const ch of text) {
    if (ch in SPACE_VARIANTS_DECODE) {
      result.whitespaceBits.push(SPACE_VARIANTS_DECODE[ch]!);
    }
  }

  const nonStandardSpaces = result.whitespaceBits.filter(b => b !== 0).length;
  if (nonStandardSpaces > 0) {
    result.confidence += Math.min(0.3, nonStandardSpaces * 0.01);
  }

  result.confidence = Math.min(1, result.confidence);
  return result;
}

export function isWatermarked(text: string): boolean {
  const result = decodeWatermark(text);
  return result.confidence > 0.3;
}

export function extractSessionId(text: string): string | null {
  const result = decodeWatermark(text);
  return result.payload?.sessionId ?? null;
}
