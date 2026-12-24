interface ShapeshiftMap {
  classMap: Record<string, string>;    // obfuscated → semantic
  attrMap: Record<string, string>;     // obfuscated attr → real attr
  seed: string;
}

export class ShapeshifterMapper {
  private map: ShapeshiftMap | null = null;

  initialize(seed: string, manifest: { classes: Record<string, string>; attrs: Record<string, string> }): void {
    this.map = {
      classMap: invert(manifest.classes),
      attrMap: invert(manifest.attrs),
      seed,
    };
  }

  resolveClass(obfuscated: string): string | undefined {
    return this.map?.classMap[obfuscated];
  }

  resolveAttr(obfuscated: string): string | undefined {
    return this.map?.attrMap[obfuscated];
  }

  applyStylesheet(css: string): string {
    if (!this.map) return css;
    let result = css;
    for (const [obfuscated, semantic] of Object.entries(this.map.classMap)) {
      result = result.replaceAll(`.${semantic}`, `.${obfuscated}`);
    }
    return result;
  }

  installStyleInterceptor(): () => void {
    const proto = typeof CSSStyleSheet !== 'undefined' ? CSSStyleSheet.prototype : null;
    if (!proto) return () => {};
    const orig = proto.insertRule;
    const self = this;
    proto.insertRule = function (rule: string, index?: number): number {
      return orig.call(this, self.applyStylesheet(rule), index);
    };
    return () => {
      proto.insertRule = orig;
    };
  }

  static generateClassName(semantic: string, seed: string): string {
    const hash = fnv1a(`${seed}:${semantic}`);
    return `_${hash}`;
  }

  static generateManifest(
    classNames: string[],
    attrNames: string[],
    seed: string,
  ): { classes: Record<string, string>; attrs: Record<string, string> } {
    const classes: Record<string, string> = {};
    for (const name of classNames) {
      classes[name] = ShapeshifterMapper.generateClassName(name, seed);
    }

    const attrs: Record<string, string> = {};
    for (const name of attrNames) {
      attrs[name] = `data-${fnv1a(`${seed}:attr:${name}`)}`;
    }

    return { classes, attrs };
  }
}

function invert(obj: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) result[v] = k;
  return result;
}

function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
