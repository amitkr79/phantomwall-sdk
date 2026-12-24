const ZW_CHARS = [
  '\u200B', // Zero-Width Space
  '\u200C', // Zero-Width Non-Joiner
  '\u200D', // Zero-Width Joiner
  '\uFEFF', // Zero-Width No-Break Space
] as const;

const BITS_PER_CHAR = 2;
const REDUNDANCY_FACTOR = 3;

const MARKER_START = '\u200B\u200D\u200B\u200D';
const MARKER_END = '\u200D\u200B\u200D\u200B';

function computeCRC8(data: Buffer): number {
  let crc = 0xff;
  for (const byte of data) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

function toBits(data: Buffer): number[] {
  const bits: number[] = [];
  for (const byte of data) {
    for (let i = 7; i >= 0; i--) {
      bits.push((byte >> i) & 1);
    }
  }
  return bits;
}

function applyRedundancy(bits: number[]): number[] {
  const expanded: number[] = [];
  for (const bit of bits) {
    for (let r = 0; r < REDUNDANCY_FACTOR; r++) {
      expanded.push(bit);
    }
  }
  return expanded;
}

function majorityVote(bits: number[]): { decoded: number[]; agreements: number[] } {
  const decoded: number[] = [];
  const agreements: number[] = [];
  for (let i = 0; i + REDUNDANCY_FACTOR - 1 < bits.length; i += REDUNDANCY_FACTOR) {
    let ones = 0;
    for (let r = 0; r < REDUNDANCY_FACTOR; r++) {
      ones += bits[i + r]!;
    }
    const vote = ones >= Math.ceil(REDUNDANCY_FACTOR / 2) ? 1 : 0;
    decoded.push(vote);
    const agreeing = vote === 1 ? ones : REDUNDANCY_FACTOR - ones;
    agreements.push(agreeing);
  }
  return { decoded, agreements };
}

function bitsToZW(bits: number[]): string {
  const padded = [...bits];
  while (padded.length % BITS_PER_CHAR !== 0) {
    padded.push(0);
  }
  let encoded = '';
  for (let i = 0; i < padded.length; i += BITS_PER_CHAR) {
    const idx = (padded[i]! << 1) | padded[i + 1]!;
    encoded += ZW_CHARS[idx];
  }
  return encoded;
}

function zwToBits(payload: string): number[] {
  const bits: number[] = [];
  for (const ch of payload) {
    const idx = ZW_CHARS.indexOf(ch as typeof ZW_CHARS[number]);
    if (idx === -1) continue;
    bits.push((idx >> 1) & 1);
    bits.push(idx & 1);
  }
  return bits;
}

export function encodeBinary(data: Buffer): string {
  const crc = computeCRC8(data);
  const withCRC = Buffer.concat([data, Buffer.from([crc])]);
  const bits = toBits(withCRC);
  const redundant = applyRedundancy(bits);
  return MARKER_START + bitsToZW(redundant) + MARKER_END;
}

export interface DecodeResult {
  data: Buffer | null;
  confidence: number;
  crcValid: boolean;
}

export function decodeBinary(text: string): Buffer | null {
  const result = decodeBinaryWithConfidence(text);
  return result.data;
}

export function decodeBinaryWithConfidence(text: string): DecodeResult {
  const segments = extractAllSegments(text);
  if (segments.length === 0) return { data: null, confidence: 0, crcValid: false };

  const allBits: number[] = [];
  for (const seg of segments) {
    allBits.push(...zwToBits(seg));
  }

  const { decoded, agreements } = majorityVote(allBits);

  const totalAgreements = agreements.reduce((s, a) => s + a, 0);
  const maxAgreements = agreements.length * REDUNDANCY_FACTOR;
  const voteConfidence = maxAgreements > 0 ? totalAgreements / maxAgreements : 0;

  const bytes: number[] = [];
  for (let i = 0; i + 7 < decoded.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) {
      byte = (byte << 1) | decoded[i + j]!;
    }
    bytes.push(byte);
  }

  if (bytes.length < 2) return { data: null, confidence: 0, crcValid: false };

  const payload = Buffer.from(bytes.slice(0, -1));
  const receivedCRC = bytes[bytes.length - 1]!;
  const expectedCRC = computeCRC8(payload);
  const crcValid = receivedCRC === expectedCRC;

  const confidence = crcValid ? voteConfidence : voteConfidence * 0.5;

  return { data: payload, confidence, crcValid };
}

function extractAllSegments(text: string): string[] {
  const segments: string[] = [];
  let searchFrom = 0;
  while (true) {
    const startIdx = text.indexOf(MARKER_START, searchFrom);
    if (startIdx === -1) break;

    const contentStart = startIdx + MARKER_START.length;
    const endIdx = text.indexOf(MARKER_END, contentStart);
    if (endIdx === -1) {
      // Partial segment at end of text — extract what remains
      const remaining = text.slice(contentStart);
      const zwOnly = remaining.replace(/[^\u200B\u200C\u200D\uFEFF]/g, '');
      if (zwOnly.length > 0) segments.push(zwOnly);
      break;
    }

    segments.push(text.slice(contentStart, endIdx));
    searchFrom = endIdx + MARKER_END.length;
  }
  return segments;
}

export function embedInText(text: string, data: Buffer): string {
  const encoded = encodeBinary(data);

  const words = text.split(' ');
  if (words.length < 4) return words[0] + encoded + (words.length > 1 ? ' ' + words.slice(1).join(' ') : '');

  // Spread across multiple insertion points
  const chunkCount = Math.max(1, Math.min(5, Math.floor(words.length / 10)));
  if (chunkCount === 1) {
    const insertIdx = Math.floor(words.length / 2);
    return words.slice(0, insertIdx).join(' ') + encoded + ' ' + words.slice(insertIdx).join(' ');
  }

  const bits = toBits(Buffer.concat([data, Buffer.from([computeCRC8(data)])]));
  const redundant = applyRedundancy(bits);
  const chunkSize = Math.ceil(redundant.length / chunkCount);
  const chunks: string[] = [];
  for (let i = 0; i < redundant.length; i += chunkSize) {
    const slice = redundant.slice(i, i + chunkSize);
    chunks.push(MARKER_START + bitsToZW(slice) + MARKER_END);
  }

  const interval = Math.floor(words.length / (chunks.length + 1));
  const parts: string[] = [];
  let chunkIdx = 0;
  for (let i = 0; i < words.length; i++) {
    parts.push(words[i]!);
    if (chunkIdx < chunks.length && (i + 1) === interval * (chunkIdx + 1)) {
      parts.push(chunks[chunkIdx]!);
      chunkIdx++;
    }
  }
  while (chunkIdx < chunks.length) {
    parts.push(chunks[chunkIdx]!);
    chunkIdx++;
  }

  return parts.join(' ');
}

export function extractFromText(text: string): Buffer | null {
  return decodeBinary(text);
}

export function extractFromTextWithConfidence(text: string): DecodeResult {
  return decodeBinaryWithConfidence(text);
}

export function stripZeroWidth(text: string): string {
  return text.replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
}
