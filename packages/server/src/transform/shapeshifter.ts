export interface ShapeshiftOptions {
  /** Deterministic session seed (same seed = identical output for CDN caching). */
  seed: string;
  /** Optional class-name transformation. Defaults to true. */
  rewriteClasses?: boolean;
  /** Optional id-attribute transformation (updates id, for, aria-labelledby). Defaults to true. */
  rewriteIds?: boolean;
  /** Optional data-* attribute transformation (preserves data-phantomwall-*). Defaults to true. */
  rewriteDataAttrs?: boolean;
  /** Optional visual-preserving wrapper nesting variation using display:contents. Defaults to false. */
  varyNesting?: boolean;
  /** Maximum wrapper depth added when varyNesting is enabled. Defaults to 2. */
  maxNestingDepth?: number;
  /** Emit reverse sourcemaps mapping obfuscated names back to originals. */
  devMode?: boolean;
  /** Prefixes exempted from class/id rewriting (e.g. framework utility hooks). */
  ignorePrefixes?: string[];
  /** Automatically preserve common framework hydration/testing data-* prefixes. Defaults to true. */
  preserveFrameworkAttrs?: boolean;
}

export interface ShapeshiftManifest {
  seed: string;
  classes: Record<string, string>;
  ids: Record<string, string>;
  attrs: Record<string, string>;
}

export interface ShapeshiftSourceMap {
  reverseClasses: Record<string, string>;
  reverseIds: Record<string, string>;
  reverseAttrs: Record<string, string>;
}

export interface ShapeshiftResult {
  html: string;
  manifest: ShapeshiftManifest;
  sourceMap?: ShapeshiftSourceMap;
}

const RESERVED_ATTR_PREFIX = 'data-phantomwall';
const FRAMEWORK_ATTR_PREFIXES = [
  'data-phantomwall',
  'data-react',
  'data-astro',
  'data-v-',
  'data-nuxt',
  'data-next',
  'data-svelte',
  'data-hydration',
  'data-testid',
];

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);
const NESTING_TAGS = new Set(['section', 'article', 'main']);

interface ParsedAttr {
  name: string;
  nameLower: string;
  /** Exact offset of attribute name inside the tag slice. */
  nameStart: number;
  nameEnd: number;
  /** Exact offset of attribute value inside quotes (or unquoted value), if present. */
  valueStart: number;
  valueEnd: number;
  hasValue: boolean;
  quote: string;
  value: string;
}

type HtmlToken =
  | { kind: 'text'; raw: string }
  | { kind: 'comment'; raw: string }
  | { kind: 'doctype'; raw: string }
  | { kind: 'raw'; tagName: string; openTag: string; content: string; closeTag: string }
  | { kind: 'tag'; tagName: string; isClose: boolean; isSelfClosing: boolean; raw: string; attrs: ParsedAttr[] };

function parseTagAttrs(tagRaw: string, startOffset: number): ParsedAttr[] {
  const attrs: ParsedAttr[] = [];
  const len = tagRaw.length;
  let i = startOffset;

  while (i < len) {
    // Skip whitespace
    while (i < len && tagRaw.charCodeAt(i) <= 32) i++;
    if (i >= len || tagRaw[i] === '>' || tagRaw[i] === '/') break;

    const nameStart = i;
    while (i < len) {
      const c = tagRaw.charCodeAt(i);
      if (c <= 32 || c === 61 || c === 62 || c === 47) break; // ws, =, >, /
      i++;
    }
    const nameEnd = i;
    if (nameEnd === nameStart) {
      i++;
      continue;
    }

    const name = tagRaw.slice(nameStart, nameEnd);
    let j = i;
    while (j < len && tagRaw.charCodeAt(j) <= 32) j++;

    if (j < len && tagRaw[j] === '=') {
      j++;
      while (j < len && tagRaw.charCodeAt(j) <= 32) j++;
      if (j < len && (tagRaw[j] === '"' || tagRaw[j] === "'")) {
        const quote = tagRaw[j]!;
        j++;
        const valueStart = j;
        while (j < len && tagRaw[j] !== quote) j++;
        const valueEnd = j;
        if (j < len) j++; // consume closing quote
        attrs.push({
          name,
          nameLower: name.toLowerCase(),
          nameStart,
          nameEnd,
          valueStart,
          valueEnd,
          hasValue: true,
          quote,
          value: tagRaw.slice(valueStart, valueEnd),
        });
        i = j;
      } else {
        const valueStart = j;
        while (j < len && tagRaw.charCodeAt(j) > 32 && tagRaw[j] !== '>') j++;
        const valueEnd = j;
        attrs.push({
          name,
          nameLower: name.toLowerCase(),
          nameStart,
          nameEnd,
          valueStart,
          valueEnd,
          hasValue: true,
          quote: '',
          value: tagRaw.slice(valueStart, valueEnd),
        });
        i = j;
      }
    } else {
      attrs.push({
        name,
        nameLower: name.toLowerCase(),
        nameStart,
        nameEnd,
        valueStart: nameEnd,
        valueEnd: nameEnd,
        hasValue: false,
        quote: '',
        value: '',
      });
      i = j;
    }
  }

  return attrs;
}

function findRawCloseTag(html: string, fromIdx: number, tagName: string): { contentEnd: number; closeEnd: number } | null {
  const target = `</${tagName}`;
  const lower = html.toLowerCase();
  let pos = fromIdx;

  while (pos < html.length) {
    const idx = lower.indexOf(target, pos);
    if (idx === -1) return null;
    const afterIdx = idx + target.length;
    const nextCh = lower[afterIdx];
    if (nextCh === '>' || nextCh === ' ' || nextCh === '\t' || nextCh === '\n' || nextCh === '\r' || nextCh === '/') {
      const closeGt = html.indexOf('>', afterIdx);
      if (closeGt === -1) return null;
      return { contentEnd: idx, closeEnd: closeGt + 1 };
    }
    pos = afterIdx;
  }
  return null;
}

/**
 * Zero-dependency O(n) linear-time HTML state-machine tokenizer.
 * Safely skips comments, doctypes, and raw-text tags (<script>, <style>, <textarea>, <title>)
 * with zero backtracking regexes on HTML markup.
 */
function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ kind: 'text', raw: html.slice(i) });
      break;
    }
    if (lt > i) {
      tokens.push({ kind: 'text', raw: html.slice(i, lt) });
    }

    // Comment <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end === -1) {
        tokens.push({ kind: 'comment', raw: html.slice(lt) });
        break;
      }
      tokens.push({ kind: 'comment', raw: html.slice(lt, end + 3) });
      i = end + 3;
      continue;
    }

    // Doctype / declaration <!...>
    if (html[lt + 1] === '!') {
      const gt = html.indexOf('>', lt + 2);
      if (gt === -1) {
        tokens.push({ kind: 'doctype', raw: html.slice(lt) });
        break;
      }
      tokens.push({ kind: 'doctype', raw: html.slice(lt, gt + 1) });
      i = gt + 1;
      continue;
    }

    // Closing or opening tag
    let cursor = lt + 1;
    const isClose = html[cursor] === '/';
    if (isClose) cursor++;

    const nameStart = cursor;
    while (cursor < len) {
      const ch = html.charCodeAt(cursor);
      const isAlphaNum =
        (ch >= 48 && ch <= 57) ||
        (ch >= 65 && ch <= 90) ||
        (ch >= 97 && ch <= 122) ||
        ch === 45 ||
        ch === 95 ||
        ch === 58;
      if (!isAlphaNum) break;
      cursor++;
    }

    if (cursor === nameStart) {
      // Stray '<' treated as literal text
      tokens.push({ kind: 'text', raw: '<' });
      i = lt + 1;
      continue;
    }

    const tagName = html.slice(nameStart, cursor).toLowerCase();

    // Scan to closing '>' respecting quoted attribute values
    let inQuote: string | null = null;
    let scan = cursor;
    while (scan < len) {
      const ch = html[scan]!;
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      scan++;
    }

    if (scan >= len) {
      // Unclosed tag at EOF — emit verbatim as text to stay safe & linear
      tokens.push({ kind: 'text', raw: html.slice(lt) });
      break;
    }

    const tagRaw = html.slice(lt, scan + 1);
    const isSelfClosing = !isClose && /\/\s*>$/.test(tagRaw);

    if (!isClose && !isSelfClosing && RAW_TEXT_TAGS.has(tagName)) {
      const closeInfo = findRawCloseTag(html, scan + 1, tagName);
      if (closeInfo) {
        tokens.push({
          kind: 'raw',
          tagName,
          openTag: tagRaw,
          content: html.slice(scan + 1, closeInfo.contentEnd),
          closeTag: html.slice(closeInfo.contentEnd, closeInfo.closeEnd),
        });
        i = closeInfo.closeEnd;
        continue;
      }
    }

    const attrs = isClose ? [] : parseTagAttrs(tagRaw, cursor - lt);
    tokens.push({ kind: 'tag', tagName, isClose, isSelfClosing, raw: tagRaw, attrs });
    i = scan + 1;
  }

  return tokens;
}

function shouldIgnoreAttr(attrNameLower: string, ignorePrefixes: string[], preserveFrameworkAttrs: boolean): boolean {
  if (attrNameLower.startsWith(RESERVED_ATTR_PREFIX)) return true;
  if (preserveFrameworkAttrs) {
    for (const prefix of FRAMEWORK_ATTR_PREFIXES) {
      if (attrNameLower.startsWith(prefix)) return true;
    }
  }
  return shouldIgnore(attrNameLower, ignorePrefixes);
}

function rewriteTagWithManifest(
  token: Extract<HtmlToken, { kind: 'tag' }>,
  manifest: ShapeshiftManifest,
  opts: { rewriteClasses: boolean; rewriteIds: boolean; rewriteDataAttrs: boolean },
): string {
  if (token.isClose || token.attrs.length === 0) return token.raw;

  const edits: Array<{ start: number; end: number; replacement: string }> = [];

  for (const attr of token.attrs) {
    if (opts.rewriteClasses && attr.nameLower === 'class' && attr.hasValue) {
      const mapped = attr.value
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(cls => manifest.classes[cls] ?? cls)
        .join(' ');
      if (mapped !== attr.value) {
        edits.push({ start: attr.valueStart, end: attr.valueEnd, replacement: mapped });
      }
    } else if (opts.rewriteIds && (attr.nameLower === 'id' || attr.nameLower === 'for') && attr.hasValue) {
      const trimmed = attr.value.trim();
      const mapped = manifest.ids[trimmed];
      if (mapped) {
        edits.push({ start: attr.valueStart, end: attr.valueEnd, replacement: mapped });
      }
    } else if (
      opts.rewriteIds &&
      (attr.nameLower === 'aria-labelledby' || attr.nameLower === 'aria-describedby') &&
      attr.hasValue
    ) {
      const mapped = attr.value
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(id => manifest.ids[id] ?? id)
        .join(' ');
      if (mapped !== attr.value) {
        edits.push({ start: attr.valueStart, end: attr.valueEnd, replacement: mapped });
      }
    } else if (opts.rewriteDataAttrs && attr.nameLower.startsWith('data-')) {
      const mappedAttr = manifest.attrs[attr.nameLower];
      if (mappedAttr) {
        edits.push({ start: attr.nameStart, end: attr.nameEnd, replacement: mappedAttr });
      }
    }
  }

  if (edits.length === 0) return token.raw;

  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let last = 0;
  for (const edit of edits) {
    out += token.raw.slice(last, edit.start) + edit.replacement;
    last = edit.end;
  }
  out += token.raw.slice(last);
  return out;
}

function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function seededRand(seed: string, salt: string): number {
  const hash = fnv1a(`${seed}:${salt}`);
  let n = parseInt(hash, 36) >>> 0;
  n ^= n << 13;
  n ^= n >>> 17;
  n ^= n << 5;
  return (n >>> 0) / 0xffffffff;
}

function shouldIgnore(name: string, ignorePrefixes: string[]): boolean {
  for (const prefix of ignorePrefixes) {
    if (name.startsWith(prefix)) return true;
  }
  return false;
}

function makeObfuscatedName(prefix: string, original: string, seed: string, used: Set<string>): string {
  let candidate = `${prefix}${fnv1a(`${seed}:${original}`)}`;
  let attempt = 1;
  while (used.has(candidate)) {
    candidate = `${prefix}${fnv1a(`${seed}:${original}:${attempt}`)}`;
    attempt++;
  }
  used.add(candidate);
  return candidate;
}

function invertRecord(record: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    out[v] = k;
  }
  return out;
}

/**
 * Rewrites CSS selectors (class, ID, and attribute selectors) inside a stylesheet
 * while preserving combinators, pseudo-classes, pseudo-elements, media queries,
 * property values, strings, and exact CSS specificity.
 */
export function rewriteCssSelectors(css: string, manifest: ShapeshiftManifest): string {
  const out: string[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    const ch = css[i]!;

    // Copy comments verbatim
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        out.push(css.slice(i));
        break;
      }
      out.push(css.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // Handle at-rules (@media, @supports, @keyframes, etc.)
    if (ch === '@') {
      const braceIdx = css.indexOf('{', i);
      const semiIdx = css.indexOf(';', i);
      if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
        out.push(css.slice(i, semiIdx + 1));
        i = semiIdx + 1;
        continue;
      }
      if (braceIdx === -1) {
        out.push(css.slice(i));
        break;
      }
      // Header (e.g. @media (min-width: 768px)) passes through verbatim
      out.push(css.slice(i, braceIdx + 1));
      i = braceIdx + 1;
      continue;
    }

    // Closing brace
    if (ch === '}') {
      out.push('}');
      i++;
      continue;
    }

    // Whitespace outside rules
    if (ch <= ' ') {
      out.push(ch);
      i++;
      continue;
    }

    // Selector prelude up to next '{'
    const openBrace = css.indexOf('{', i);
    if (openBrace === -1) {
      out.push(css.slice(i));
      break;
    }

    const selectorPrelude = css.slice(i, openBrace);
    out.push(rewriteSelectorGroup(selectorPrelude, manifest));
    out.push('{');
    i = openBrace + 1;

    // Copy declaration block verbatim (respecting strings & comments)
    let depth = 1;
    let inQuote: string | null = null;
    const blockStart = i;
    while (i < len && depth > 0) {
      const c = css[i]!;
      if (inQuote) {
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === inQuote) inQuote = null;
      } else if (c === '"' || c === "'") {
        inQuote = c;
      } else if (c === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        if (end === -1) {
          i = len;
          break;
        }
        i = end + 2;
        continue;
      } else if (c === '{') {
        depth++;
      } else if (c === '}') {
        depth--;
        if (depth === 0) {
          out.push(css.slice(blockStart, i));
          out.push('}');
          i++;
          break;
        }
      }
      i++;
    }
  }

  return out.join('');
}

function rewriteSelectorGroup(prelude: string, manifest: ShapeshiftManifest): string {
  // Attribute selectors: [data-foo] or [data-foo="bar"]
  let result = prelude.replace(/\[\s*(data-[a-zA-Z0-9_-]+)/g, (match, attr: string) => {
    const mapped = manifest.attrs[attr];
    return mapped ? match.replace(attr, mapped) : match;
  });

  // Class selectors: .foo (handles escaped chars like Tailwind's sm\:flex)
  result = result.replace(/\.((?:\\[.:/[\]()!@#%^&*+~=,<>?]|[-_a-zA-Z0-9])+)/g, (match, cls: string) => {
    const unescaped = cls.replace(/\\(.)/g, '$1');
    const mapped = manifest.classes[unescaped] ?? manifest.classes[cls];
    return mapped ? `.${mapped}` : match;
  });

  // ID selectors: #foo
  result = result.replace(/#([-_a-zA-Z0-9]+)/g, (match, id: string) => {
    const mapped = manifest.ids[id];
    return mapped ? `#${mapped}` : match;
  });

  return result;
}

/**
 * Calculates CSS specificity [id, class/attr/pseudo-class, element/pseudo-element]
 * for verification and automated specificity-preservation tests.
 */
export function computeSelectorSpecificity(selector: string): [number, number, number] {
  const cleaned = selector
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"[^"]*"|'[^']*'/g, '');

  const ids = (cleaned.match(/#[-_a-zA-Z0-9]+/g) ?? []).length;
  const classes = (cleaned.match(/\.[-_a-zA-Z0-9]+/g) ?? []).length;
  const attrs = (cleaned.match(/\[[^\]]+\]/g) ?? []).length;
  const pseudoClasses = (cleaned.match(/(?<!:):[-_a-zA-Z0-9]+/g) ?? []).length;
  const pseudoElements = (cleaned.match(/::[-_a-zA-Z0-9]+/g) ?? []).length;

  const withoutSpecial = cleaned
    .replace(/#[-_a-zA-Z0-9]+/g, ' ')
    .replace(/\.[-_a-zA-Z0-9]+/g, ' ')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/::[-_a-zA-Z0-9]+/g, ' ')
    .replace(/:[-_a-zA-Z0-9]+(\([^)]*\))?/g, ' ')
    .replace(/[>+~*,()]/g, ' ');

  const elements = withoutSpecial
    .trim()
    .split(/\s+/)
    .filter(token => /^[a-zA-Z][a-zA-Z0-9-]*$/.test(token)).length;

  return [ids, classes + attrs + pseudoClasses, elements + pseudoElements];
}

/**
 * Deterministically shapeshifts an HTML document (classes, IDs, custom data-* attrs,
 * embedded <style> blocks, and optional display:contents wrapper nesting).
 */
export function shapeshiftHtml(html: string, options: ShapeshiftOptions): ShapeshiftResult {
  const {
    seed,
    rewriteClasses = true,
    rewriteIds = true,
    rewriteDataAttrs = true,
    varyNesting = false,
    maxNestingDepth = 2,
    devMode = process.env.NODE_ENV === 'development',
    ignorePrefixes = [],
    preserveFrameworkAttrs = true,
  } = options;

  const manifest: ShapeshiftManifest = {
    seed,
    classes: {},
    ids: {},
    attrs: {},
  };

  const usedClasses = new Set<string>();
  const usedIds = new Set<string>();
  const usedAttrs = new Set<string>();

  const tokens = tokenizeHtml(html);

  // Pass 1: Collect unique class names, IDs, and data-* attributes strictly from parsed HTML tags
  for (const token of tokens) {
    if (token.kind !== 'tag' || token.isClose) continue;
    for (const attr of token.attrs) {
      if (rewriteClasses && attr.nameLower === 'class' && attr.hasValue) {
        for (const cls of attr.value.trim().split(/\s+/)) {
          if (!cls || manifest.classes[cls] || shouldIgnore(cls, ignorePrefixes)) continue;
          manifest.classes[cls] = makeObfuscatedName('pw_', cls, seed, usedClasses);
        }
      } else if (rewriteIds && attr.nameLower === 'id' && attr.hasValue) {
        const id = attr.value.trim();
        if (id && !manifest.ids[id] && !shouldIgnore(id, ignorePrefixes)) {
          manifest.ids[id] = makeObfuscatedName('pwi_', id, seed, usedIds);
        }
      } else if (
        rewriteDataAttrs &&
        attr.nameLower.startsWith('data-') &&
        !shouldIgnoreAttr(attr.nameLower, ignorePrefixes, preserveFrameworkAttrs) &&
        !manifest.attrs[attr.nameLower]
      ) {
        manifest.attrs[attr.nameLower] = makeObfuscatedName('data-pw-', attr.nameLower, seed, usedAttrs);
      }
    }
  }

  // Pass 2: Emit transformed tokens in linear time (with optional display:contents nesting)
  const output: string[] = [];
  const nestingStack: Array<{ tagName: string; depth: number }> = [];
  let blockCounter = 0;

  for (const token of tokens) {
    if (token.kind === 'text' || token.kind === 'comment' || token.kind === 'doctype') {
      output.push(token.raw);
      continue;
    }

    if (token.kind === 'raw') {
      if (token.tagName === 'style') {
        output.push(token.openTag, rewriteCssSelectors(token.content, manifest), token.closeTag);
      } else {
        output.push(token.openTag, token.content, token.closeTag);
      }
      continue;
    }

    if (token.isClose) {
      if (varyNesting && NESTING_TAGS.has(token.tagName)) {
        for (let s = nestingStack.length - 1; s >= 0; s--) {
          if (nestingStack[s]!.tagName === token.tagName) {
            const popped = nestingStack.splice(s, 1)[0]!;
            output.push('</div>'.repeat(popped.depth));
            break;
          }
        }
      }
      output.push(token.raw);
      continue;
    }

    output.push(
      rewriteTagWithManifest(token, manifest, { rewriteClasses, rewriteIds, rewriteDataAttrs }),
    );

    if (varyNesting && maxNestingDepth > 0 && !token.isSelfClosing && NESTING_TAGS.has(token.tagName)) {
      const idx = blockCounter++;
      const depth = 1 + Math.floor(seededRand(seed, `nest:${idx}`) * maxNestingDepth);
      const wrappersOpen = Array.from(
        { length: depth },
        (_, d) => `<div data-phantomwall-w="${fnv1a(`${seed}:${idx}:${d}`)}" style="display:contents">`,
      ).join('');
      output.push(wrappersOpen);
      nestingStack.push({ tagName: token.tagName, depth });
    }
  }

  // Close any unclosed nesting wrappers safely
  for (let s = nestingStack.length - 1; s >= 0; s--) {
    output.push('</div>'.repeat(nestingStack[s]!.depth));
  }

  const out: ShapeshiftResult = { html: output.join(''), manifest };

  if (devMode) {
    out.sourceMap = {
      reverseClasses: invertRecord(manifest.classes),
      reverseIds: invertRecord(manifest.ids),
      reverseAttrs: invertRecord(manifest.attrs),
    };
  }

  return out;
}
