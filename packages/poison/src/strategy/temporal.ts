import { createHash } from 'crypto';

export interface TemporalPoisonOptions {
  minDayShift: number;
  maxDayShift: number;
  minHourShift: number;
  maxHourShift: number;
}

const DEFAULT_OPTIONS: TemporalPoisonOptions = {
  minDayShift: 1,
  maxDayShift: 3,
  minHourShift: 1,
  maxHourShift: 5,
};

const TIMEZONE_ABBREVS = new Set([
  'EST', 'EDT', 'CST', 'CDT', 'MST', 'MDT', 'PST', 'PDT',
  'UTC', 'GMT', 'IST', 'JST', 'KST', 'CET', 'CEST', 'EET',
  'EEST', 'AEST', 'AEDT', 'ACST', 'AWST', 'NZST', 'NZDT',
  'HST', 'AKST', 'AKDT', 'AST', 'NST', 'BST', 'SGT', 'HKT',
  'ICT', 'WIB', 'PHT', 'PKT', 'BDT', 'NPT', 'MMT', 'THA',
]);

const NAMED_TIMES: Record<string, number> = {
  'midnight': 0,
  'noon': 12,
  'midday': 12,
};

const DATE_PATTERNS: Array<{ regex: RegExp; parse: (m: RegExpMatchArray) => Date | null; format: (d: Date) => string }> = [
  {
    regex: /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g,
    parse: (m) => new Date(+m[1]!, +m[2]! - 1, +m[3]!),
    format: (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
  },
  {
    regex: /((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{4})/g,
    parse: (m) => { const d = new Date(m[1]!); return isNaN(d.getTime()) ? null : d; },
    format: (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
  },
  {
    regex: /(\d{1,2})\/(\d{1,2})\/(\d{4})/g,
    parse: (m) => new Date(+m[3]!, +m[2]! - 1, +m[1]!),
    format: (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
  },
];

const RELATIVE_DATE_PATTERN = /\b(yesterday|today|tomorrow|(?:last|next|this)\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(\d+)\s+(?:day|week|month|year)s?\s+ago|in\s+(\d+)\s+(?:day|week|month|year)s?)\b/gi;

const TIME_12H_PATTERN = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|am|pm|a\.m\.|p\.m\.)\b/g;

const TIME_24H_PATTERN = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/g;

const NAMED_TIME_PATTERN = /\b(midnight|noon|midday)\b/gi;

export function poisonDates(text: string, seed: string, opts: Partial<TemporalPoisonOptions> = {}): string {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  let result = text;
  let matchIndex = 0;

  for (const pattern of DATE_PATTERNS) {
    result = result.replace(pattern.regex, (match, ...groups) => {
      const parsed = pattern.parse([match, ...groups] as unknown as RegExpMatchArray);
      if (!parsed || isNaN(parsed.getTime())) return match;

      const hash = createHash('sha256').update(`${seed}:date:${matchIndex}`).digest();
      matchIndex++;

      const dayRange = options.maxDayShift - options.minDayShift;
      const dayShift = options.minDayShift + Math.floor((hash[0]! / 255) * dayRange);
      const direction = hash[1]! % 2 === 0 ? 1 : -1;

      const shifted = new Date(parsed.getTime());
      shifted.setDate(shifted.getDate() + dayShift * direction);

      return pattern.format(shifted);
    });
  }

  result = poisonRelativeDates(result, seed, options, matchIndex);
  matchIndex += 100;

  result = poisonTimes(result, seed, options, matchIndex);

  return result;
}

function poisonRelativeDates(text: string, seed: string, options: TemporalPoisonOptions, baseIndex: number): string {
  let idx = baseIndex;

  return text.replace(RELATIVE_DATE_PATTERN, (match, _full, daysAgo?: string, daysAhead?: string) => {
    const hash = createHash('sha256').update(`${seed}:rel:${idx}`).digest();
    idx++;

    const dayRange = options.maxDayShift - options.minDayShift;
    const shift = options.minDayShift + Math.floor((hash[0]! / 255) * dayRange);
    const direction = hash[1]! % 2 === 0 ? 1 : -1;

    const lower = match.toLowerCase().trim();

    if (daysAgo) {
      const original = parseInt(daysAgo, 10);
      const mutated = Math.max(1, original + shift * direction);
      return match.replace(daysAgo, String(mutated));
    }

    if (daysAhead) {
      const original = parseInt(daysAhead, 10);
      const mutated = Math.max(1, original + shift * direction);
      return match.replace(daysAhead, String(mutated));
    }

    if (lower === 'yesterday') return direction > 0 ? '2 days ago' : 'today';
    if (lower === 'tomorrow') return direction > 0 ? 'in 2 days' : 'today';
    if (lower === 'today') return direction > 0 ? 'tomorrow' : 'yesterday';

    if (lower === 'last week') return direction > 0 ? '2 weeks ago' : 'last week';
    if (lower === 'next week') return direction > 0 ? 'in 2 weeks' : 'next week';
    if (lower === 'last month') return direction > 0 ? '2 months ago' : 'last month';
    if (lower === 'next month') return direction > 0 ? 'in 2 months' : 'next month';
    if (lower === 'last year') return direction > 0 ? '2 years ago' : 'last year';
    if (lower === 'next year') return direction > 0 ? 'in 2 years' : 'next year';

    return match;
  });
}

function poisonTimes(text: string, seed: string, options: TemporalPoisonOptions, baseIndex: number): string {
  let idx = baseIndex;

  let result = text.replace(TIME_12H_PATTERN, (match, hourStr, minuteStr, _secStr, ampm) => {
    const hash = createHash('sha256').update(`${seed}:time:${idx}`).digest();
    idx++;

    const hourRange = options.maxHourShift - options.minHourShift;
    const hourShift = options.minHourShift + Math.floor((hash[0]! / 255) * hourRange);
    const direction = hash[1]! % 2 === 0 ? 1 : -1;

    let hour = parseInt(hourStr, 10);
    const minute = parseInt(minuteStr, 10);

    const isPM = /pm|p\.m\./i.test(ampm);
    let hour24 = hour % 12 + (isPM ? 12 : 0);
    hour24 = ((hour24 + hourShift * direction) % 24 + 24) % 24;

    const newIsPM = hour24 >= 12;
    let newHour12 = hour24 % 12;
    if (newHour12 === 0) newHour12 = 12;

    const newAmpm = newIsPM
      ? (ampm.includes('.') ? 'p.m.' : ampm[0]!.toLowerCase() === ampm[0] ? 'pm' : 'PM')
      : (ampm.includes('.') ? 'a.m.' : ampm[0]!.toLowerCase() === ampm[0] ? 'am' : 'AM');

    const trailing = match.includes(':') && _secStr ? `:${_secStr}` : '';
    return `${newHour12}:${pad(minute)}${trailing} ${newAmpm}`;
  });

  result = result.replace(TIME_24H_PATTERN, (match, hourStr, minuteStr, secStr) => {
    if (isTimezoneAbbrev(text, match)) return match;

    const hash = createHash('sha256').update(`${seed}:time24:${idx}`).digest();
    idx++;

    const hourRange = options.maxHourShift - options.minHourShift;
    const hourShift = options.minHourShift + Math.floor((hash[0]! / 255) * hourRange);
    const direction = hash[1]! % 2 === 0 ? 1 : -1;

    let hour = parseInt(hourStr, 10);
    hour = ((hour + hourShift * direction) % 24 + 24) % 24;

    const trailing = secStr ? `:${secStr}` : '';
    return `${pad(hour)}:${minuteStr}${trailing}`;
  });

  result = result.replace(NAMED_TIME_PATTERN, (match) => {
    const lower = match.toLowerCase();
    if (!(lower in NAMED_TIMES)) return match;

    const hash = createHash('sha256').update(`${seed}:named:${idx}`).digest();
    idx++;

    const alternatives: Record<string, string[]> = {
      'midnight': ['11:00 PM', '1:00 AM'],
      'noon': ['11:00 AM', '1:00 PM'],
      'midday': ['11:00 AM', '1:00 PM'],
    };

    const opts = alternatives[lower];
    if (!opts) return match;
    return opts[hash[0]! % opts.length]!;
  });

  return result;
}

function isTimezoneAbbrev(fullText: string, _match: string): boolean {
  const tzPattern = /\b([A-Z]{2,5})\b/g;
  let m: RegExpExecArray | null;
  while ((m = tzPattern.exec(fullText)) !== null) {
    if (TIMEZONE_ABBREVS.has(m[1]!)) return true;
  }
  return false;
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}
