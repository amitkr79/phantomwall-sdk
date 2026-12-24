import { createHash, createHmac } from 'crypto';
import { encodeBinary, embedInText } from '../unicode/steganography';
import { findSynonymEntry, chooseSynonym } from '../synonym/dictionary';

const SPACE_VARIANTS = [
  ' ',       // normal space (0)
  '\u2009',  // thin space   (1)
  '\u200A',  // hair space   (2)
  '\u2008',  // punctuation space (3)
] as const;

const DEFAULT_DENSITY = 5;
const REDUNDANCY_FACTOR = 3;
const CRC_BYTES = 1;
const BITS_PER_ZW_CHAR = 2;
const MARKER_OVERHEAD = 8;

const DENSITY_PRESETS = {
  subtle: 10,
  moderate: 35,
  aggressive: 80,
} as const;

export type WatermarkDensityPreset = keyof typeof DENSITY_PRESETS;
export type WatermarkContentType = 'prose' | 'code' | 'table';

export interface WatermarkLayerConfig {
  unicode?: boolean;
  synonym?: boolean;
  whitespace?: boolean;
}

export interface WatermarkPayload {
  sessionId: string;
  timestamp: number;
  checksum: string;
  /** Optional 16-bit hex IP hash for extended attribution. */
  ipHash?: string;
  /** Optional 16-bit custom metadata tag (up to 4 hex chars / short string). */
  custom?: string;
}

export interface WatermarkOptions {
  density?: number | WatermarkDensityPreset;
  layers?: WatermarkLayerConfig;
  contentType?: WatermarkContentType;
  ip?: string;
  custom?: string;
}

function resolveDensity(density?: number | WatermarkDensityPreset): number {
  if (typeof density === 'string') return DENSITY_PRESETS[density];
  return density ?? DEFAULT_DENSITY;
}

function resolveLayers(
  layers: WatermarkLayerConfig | undefined,
  contentType: WatermarkContentType,
): Required<WatermarkLayerConfig> {
  // Never rewrite words inside code blocks; never corrupt numeric table alignment with whitespace
  if (contentType === 'code') {
    return {
      unicode: layers?.unicode ?? true,
      synonym: false,
      whitespace: layers?.whitespace ?? false,
    };
  }
  if (contentType === 'table') {
    return {
      unicode: layers?.unicode ?? true,
      synonym: layers?.synonym ?? false,
      whitespace: layers?.whitespace ?? false,
    };
  }
  return {
    unicode: layers?.unicode ?? true,
    synonym: layers?.synonym ?? true,
    whitespace: layers?.whitespace ?? true,
  };
}

export function encodeWatermark(text: string, sessionSeed: string, options?: WatermarkOptions): string {
  const density = resolveDensity(options?.density);
  const contentType: WatermarkContentType = options?.contentType ?? 'prose';
  const layers = resolveLayers(options?.layers, contentType);

  const payload = buildPayload(sessionSeed, options?.ip, options?.custom);
  const payloadBuf = Buffer.from(JSON.stringify(payload), 'utf-8');

  if (layers.unicode) {
    validatePayloadSize(text, payloadBuf, density);
  }

  // Protect <code> and <pre> blocks when encoding prose/HTML
  const protectedBlocks: string[] = [];
  let result = text;
  if (contentType === 'prose') {
    result = result.replace(/<(code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, (match) => {
      const token = `\u0000PW_CODE_${protectedBlocks.length}\u0000`;
      protectedBlocks.push(match);
      return token;
    });
  }

  // Layer 1: Zero-width unicode steganography
  if (layers.unicode) {
    result = embedZeroWidth(result, payloadBuf, density);
  }

  // Layer 2: Synonym substitution
  if (layers.synonym) {
    result = applySynonymSubstitution(result, sessionSeed);
  }

  // Layer 3: Whitespace variation
  if (layers.whitespace) {
    result = applyWhitespaceVariation(result, sessionSeed);
  }

  // Restore protected code blocks verbatim
  for (let i = protectedBlocks.length - 1; i >= 0; i--) {
    result = result.replace(`\u0000PW_CODE_${i}\u0000`, protectedBlocks[i]!);
  }

  return result;
}

function validatePayloadSize(text: string, payloadBuf: Buffer, density: number): void {
  const totalPayloadBits = (payloadBuf.length + CRC_BYTES) * 8;
  const redundantBits = totalPayloadBits * REDUNDANCY_FACTOR;
  const zwCharsNeeded = Math.ceil(redundantBits / BITS_PER_ZW_CHAR);
  const totalCharsNeeded = zwCharsNeeded + MARKER_OVERHEAD;

  const maxEmbedPoints = Math.max(1, Math.floor(text.length * density / 100));
  const availableCapacity = maxEmbedPoints * text.length;

  if (totalCharsNeeded > availableCapacity && totalCharsNeeded > text.length) {
    throw new Error(
      `Payload too large for text: need ${totalCharsNeeded} chars capacity but text is ${text.length} chars. Reduce payload or increase text length.`
    );
  }
}

function buildPayload(sessionSeed: string, ip?: string, custom?: string): WatermarkPayload {
  const timestamp = Date.now();
  const sessionId = createHash('sha256')
    .update(sessionSeed)
    .digest('hex')
    .slice(0, 16);

  const checksum = createHmac('sha256', sessionSeed)
    .update(`${sessionId}:${timestamp}`)
    .digest('hex')
    .slice(0, 8);

  const payload: WatermarkPayload = { sessionId, timestamp, checksum };

  if (ip) {
    payload.ipHash = createHash('sha256').update(`ip:${ip}`).digest('hex').slice(0, 4);
  }
  if (custom) {
    payload.custom = custom.slice(0, 4);
  }

  return payload;
}

function embedZeroWidth(text: string, data: Buffer, density: number): string {
  const embedPoints = Math.max(1, Math.floor(text.length * density / 100));

  if (embedPoints <= 1) {
    return embedInText(text, data);
  }

  const encoded = encodeBinary(data);

  const sentences = text.split(/(?<=[.!?])\s+/);
  if (sentences.length < 2) return text + encoded;

  if (sentences.length <= embedPoints) {
    return sentences[0] + encoded + ' ' + sentences.slice(1).join(' ');
  }

  return embedInText(text, data);
}

function applySynonymSubstitution(text: string, seed: string): string {
  const hashBytes = createHash('sha256').update(seed).digest();
  let bitIndex = 0;

  return text.replace(/\b(\w+)\b/g, (match) => {
    const entry = findSynonymEntry(match);
    if (!entry || bitIndex >= hashBytes.length * 8) return match;

    const byteIdx = Math.floor(bitIndex / 8);
    const bitOffset = bitIndex % 8;
    const bits = (hashBytes[byteIdx]! >> (8 - bitOffset - entry.bitsPerChoice)) &
      ((1 << entry.bitsPerChoice) - 1);

    bitIndex += entry.bitsPerChoice;

    const replacement = chooseSynonym(entry, bits);

    if (match[0] === match[0]!.toUpperCase()) {
      return replacement[0]!.toUpperCase() + replacement.slice(1);
    }
    return replacement;
  });
}

function applyWhitespaceVariation(text: string, seed: string): string {
  const hash = createHash('sha256').update('ws:' + seed).digest();
  let idx = 0;

  return text.replace(/ /g, () => {
    if (idx >= hash.length) return ' ';
    const variant = hash[idx]! % SPACE_VARIANTS.length;
    idx++;
    return SPACE_VARIANTS[variant]!;
  });
}
