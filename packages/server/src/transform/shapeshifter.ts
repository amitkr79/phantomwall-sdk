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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  // Pass 1: Collect unique class names, IDs, and data-* attributes from HTML tags
  // Skip contents of <script> and <style> when scanning attributes.
  const scanSource = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');

  if (rewriteClasses) {
    const classRegex = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m: RegExpExecArray | null;
    while ((m = classRegex.exec(scanSource)) !== null) {
      const value = m[1] ?? m[2] ?? '';
      for (const token of value.trim().split(/\s+/)) {
        if (!token || manifest.classes[token] || shouldIgnore(token, ignorePrefixes)) continue;
        manifest.classes[token] = makeObfuscatedName('pw_', token, seed, usedClasses);
      }
    }
  }

  if (rewriteIds) {
    const idRegex = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m: RegExpExecArray | null;
    while ((m = idRegex.exec(scanSource)) !== null) {
      const id = (m[1] ?? m[2] ?? '').trim();
      if (!id || manifest.ids[id] || shouldIgnore(id, ignorePrefixes)) continue;
      manifest.ids[id] = makeObfuscatedName('pwi_', id, seed, usedIds);
    }
  }

  if (rewriteDataAttrs) {
    const attrRegex = /\s(data-[a-zA-Z0-9_-]+)(?=\s|=|>|\/)/g;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(scanSource)) !== null) {
      const attr = m[1]!;
      if (attr.startsWith(RESERVED_ATTR_PREFIX) || manifest.attrs[attr] || shouldIgnore(attr, ignorePrefixes)) {
        continue;
      }
      manifest.attrs[attr] = makeObfuscatedName('data-pw-', attr, seed, usedAttrs);
    }
  }

  // Pass 2: Rewrite <style> blocks with CSS specificity preservation
  let result = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_full, open: string, css: string, close: string) => {
    return `${open}${rewriteCssSelectors(css, manifest)}${close}`;
  });

  // Pass 3: Rewrite HTML attributes outside <script> and <style>
  const segments = result.split(/(<(?:script|style)\b[\s\S]*?<\/(?:script|style)>)/gi);
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s]!;
    if (/^<(?:script|style)\b/i.test(seg)) continue;

    let updated = seg;

    if (rewriteClasses && Object.keys(manifest.classes).length > 0) {
      updated = updated.replace(/\bclass\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, _q: string, dq?: string, sq?: string) => {
        const quote = dq !== undefined ? '"' : "'";
        const value = dq ?? sq ?? '';
        const mapped = value
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map(cls => manifest.classes[cls] ?? cls)
          .join(' ');
        return `class=${quote}${mapped}${quote}`;
      });
    }

    if (rewriteIds && Object.keys(manifest.ids).length > 0) {
      updated = updated.replace(/\b(id|for)\s*=\s*("([^"]*)"|'([^']*)')/gi, (match, attrName: string, _q: string, dq?: string, sq?: string) => {
        const quote = dq !== undefined ? '"' : "'";
        const value = (dq ?? sq ?? '').trim();
        const mapped = manifest.ids[value];
        return mapped ? `${attrName}=${quote}${mapped}${quote}` : match;
      });

      updated = updated.replace(/\baria-labelledby\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, _q: string, dq?: string, sq?: string) => {
        const quote = dq !== undefined ? '"' : "'";
        const value = dq ?? sq ?? '';
        const mapped = value
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map(id => manifest.ids[id] ?? id)
          .join(' ');
        return `aria-labelledby=${quote}${mapped}${quote}`;
      });
    }

    if (rewriteDataAttrs) {
      for (const [origAttr, mappedAttr] of Object.entries(manifest.attrs)) {
        const attrPattern = new RegExp(`(\\s)${escapeRegExp(origAttr)}(?=\\s|=|>|/)`, 'g');
        updated = updated.replace(attrPattern, `$1${mappedAttr}`);
      }
    }

    segments[s] = updated;
  }

  result = segments.join('');

  // Pass 4: Optional deterministic visual-preserving wrapper nesting (display:contents)
  if (varyNesting && maxNestingDepth > 0) {
    let blockCounter = 0;
    result = result.replace(/(<(?:section|article|main)\b[^>]*>)([\s\S]*?)(<\/(?:section|article|main)>)/gi, (_m, open: string, inner: string, close: string) => {
      const idx = blockCounter++;
      const depth = 1 + Math.floor(seededRand(seed, `nest:${idx}`) * maxNestingDepth);
      const wrappersOpen = Array.from(
        { length: depth },
        (_, d) => `<div data-phantomwall-w="${fnv1a(`${seed}:${idx}:${d}`)}" style="display:contents">`,
      ).join('');
      const wrappersClose = '</div>'.repeat(depth);
      return `${open}${wrappersOpen}${inner}${wrappersClose}${close}`;
    });
  }

  const out: ShapeshiftResult = { html: result, manifest };

  if (devMode) {
    out.sourceMap = {
      reverseClasses: invertRecord(manifest.classes),
      reverseIds: invertRecord(manifest.ids),
      reverseAttrs: invertRecord(manifest.attrs),
    };
  }

  return out;
}
