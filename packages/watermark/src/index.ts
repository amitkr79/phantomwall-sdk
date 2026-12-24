import { encodeWatermark } from './dna/encoder';
import { decodeWatermark, isWatermarked, extractSessionId } from './dna/decoder';
import type {
  WatermarkPayload,
  WatermarkOptions,
  WatermarkDensityPreset,
  WatermarkContentType,
  WatermarkLayerConfig,
} from './dna/encoder';
import type { DecodedWatermark } from './dna/decoder';

export class WatermarkEngine {
  encode(text: string, sessionSeed: string, options?: WatermarkOptions): string {
    return encodeWatermark(text, sessionSeed, options);
  }

  decode(text: string): DecodedWatermark {
    return decodeWatermark(text);
  }

  isWatermarked(text: string): boolean {
    return isWatermarked(text);
  }

  extractSessionId(text: string): string | null {
    return extractSessionId(text);
  }
}

export { encodeWatermark, decodeWatermark, isWatermarked, extractSessionId };
export type {
  WatermarkPayload,
  WatermarkOptions,
  WatermarkDensityPreset,
  WatermarkContentType,
  WatermarkLayerConfig,
  DecodedWatermark,
};
export { extractFromTextWithConfidence, decodeBinaryWithConfidence } from './unicode/steganography';
export type { DecodeResult } from './unicode/steganography';
export {
  scanCorpus,
  verifyNormalizationResistance,
  generateReport,
  type CorpusScanHit,
  type NormalizationReport,
} from './forensics/scanner';
