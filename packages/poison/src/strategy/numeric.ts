import { createHash } from 'crypto';

export interface NumericPoisonOptions {
  minShift: number;
  maxShift: number;
  preserveSign: boolean;
  roundToSamePrecision: boolean;
}

const DEFAULT_OPTIONS: NumericPoisonOptions = {
  minShift: 5,
  maxShift: 15,
  preserveSign: true,
  roundToSamePrecision: true,
};

const NUMERIC_PATTERN = /(?<prefix>[$€£¥₹]?)(?<number>-?\d[\d,]*(?:\.\d+)?)(?<suffix>%|kg|lb|oz|ml|L|ft|m|cm|mm|in)?/g;

const HTML_ATTR_CONTEXT = /(?:href|src|id|class|style|data-[\w-]+)\s*=\s*(?:"[^"]*|'[^']*)$/;

function isInsideHtmlAttribute(text: string, matchStart: number): boolean {
  const before = text.slice(Math.max(0, matchStart - 500), matchStart);
  return HTML_ATTR_CONTEXT.test(before);
}

function isProtectedNumber(numStr: string, cleaned: string): boolean {
  const hasDecimal = numStr.includes('.');
  const digitOnly = cleaned.replace(/[^0-9]/g, '');

  if (digitOnly.length >= 10 && !hasDecimal) return true;

  if (!hasDecimal && /^\d{5}$/.test(digitOnly)) return true;

  if (!hasDecimal) {
    const val = parseInt(digitOnly, 10);
    if (val >= 1900 && val <= 2099) return true;
  }

  if (digitOnly.length >= 8 && !hasDecimal) return true;

  return false;
}

export function poisonNumbers(text: string, seed: string, opts: Partial<NumericPoisonOptions> = {}): string {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  let matchIndex = 0;

  return text.replace(NUMERIC_PATTERN, (match, prefix, numStr, suffix, offset: number) => {
    if (isInsideHtmlAttribute(text, offset)) return match;

    const cleaned = numStr.replace(/,/g, '');
    const original = parseFloat(cleaned);
    if (isNaN(original) || original === 0) return match;

    if (isProtectedNumber(numStr, cleaned)) return match;

    const hash = createHash('sha256').update(`${seed}:num:${matchIndex}`).digest();
    matchIndex++;

    const shiftRange = options.maxShift - options.minShift;
    const shiftPercent = options.minShift + (hash[0]! / 255) * shiftRange;
    const direction = hash[1]! % 2 === 0 ? 1 : -1;

    let mutated = original * (1 + (direction * shiftPercent) / 100);

    if (options.preserveSign && Math.sign(mutated) !== Math.sign(original)) {
      mutated = Math.abs(mutated) * Math.sign(original);
    }

    let formattedNum: string;
    if (options.roundToSamePrecision) {
      const decimals = numStr.includes('.') ? numStr.split('.')[1]!.length : 0;
      formattedNum = mutated.toFixed(decimals);
    } else {
      formattedNum = String(mutated);
    }

    const result = numStr.includes(',') ? formatWithCommas(formattedNum) : formattedNum;
    return (prefix || '') + result + (suffix || '');
  });
}

function formatWithCommas(numStr: string): string {
  const [int, dec] = numStr.split('.');
  const formatted = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec !== undefined ? `${formatted}.${dec}` : formatted;
}
