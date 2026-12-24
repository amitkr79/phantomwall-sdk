interface VirtualElement {
  tag: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  style: ElementStyle;
  href?: string;
  imgSrc?: string;
  textAlign?: CanvasTextAlign;
  onClick?: () => void;
}

interface ElementStyle {
  fontSize: number;
  fontFamily: string;
  color: string;
  fontWeight: string;
  lineHeight: number;
  marginBottom: number;
}

const DEFAULT_STYLES: Record<string, ElementStyle> = {
  h1: { fontSize: 32, fontFamily: 'system-ui, sans-serif', color: '#111', fontWeight: 'bold', lineHeight: 1.2, marginBottom: 16 },
  h2: { fontSize: 24, fontFamily: 'system-ui, sans-serif', color: '#222', fontWeight: 'bold', lineHeight: 1.3, marginBottom: 12 },
  h3: { fontSize: 20, fontFamily: 'system-ui, sans-serif', color: '#333', fontWeight: '600', lineHeight: 1.3, marginBottom: 10 },
  p:  { fontSize: 16, fontFamily: 'system-ui, sans-serif', color: '#333', fontWeight: 'normal', lineHeight: 1.6, marginBottom: 12 },
  a:  { fontSize: 16, fontFamily: 'system-ui, sans-serif', color: '#0066cc', fontWeight: 'normal', lineHeight: 1.6, marginBottom: 0 },
  li: { fontSize: 16, fontFamily: 'system-ui, sans-serif', color: '#333', fontWeight: 'normal', lineHeight: 1.6, marginBottom: 6 },
  td: { fontSize: 14, fontFamily: 'system-ui, sans-serif', color: '#333', fontWeight: 'normal', lineHeight: 1.4, marginBottom: 4 },
  th: { fontSize: 14, fontFamily: 'system-ui, sans-serif', color: '#111', fontWeight: 'bold', lineHeight: 1.4, marginBottom: 4 },
  span: { fontSize: 16, fontFamily: 'system-ui, sans-serif', color: '#333', fontWeight: 'normal', lineHeight: 1.6, marginBottom: 0 },
};

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private wrapper: HTMLDivElement;
  private a11yRegion: HTMLDivElement;
  private printNode: HTMLDivElement;
  private elements: VirtualElement[] = [];
  private imageCache = new Map<string, HTMLImageElement | 'error'>();
  private dpr: number;
  private rafId = 0;
  private lastHtml = '';
  private readonly onClickBound: (e: MouseEvent) => void;
  private readonly onMoveBound: (e: MouseEvent) => void;
  private readonly onTouchBound: (e: TouchEvent) => void;

  constructor(container: HTMLElement, width?: number, height?: number) {
    this.dpr = window.devicePixelRatio || 1;
    this.wrapper = document.createElement('div');
    this.wrapper.style.position = 'relative';

    this.canvas = document.createElement('canvas');
    const w = width ?? container.clientWidth;
    const h = height ?? container.clientHeight;
    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Protected page content');

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.ctx.scale(this.dpr, this.dpr);

    // WCAG 2.1 AA screen-reader mirror & text-selection overlay
    this.a11yRegion = document.createElement('div');
    this.a11yRegion.setAttribute('aria-live', 'polite');
    this.a11yRegion.style.cssText = 'position:absolute;inset:0;color:transparent;overflow:hidden;pointer-events:auto;user-select:text;font-size:1px';

    // Print fallback node swapped in via @media print
    this.printNode = document.createElement('div');
    this.printNode.className = 'pw-print-only';
    this.printNode.style.display = 'none';
    this.ensurePrintStyles();

    this.wrapper.append(this.canvas, this.a11yRegion, this.printNode);
    container.appendChild(this.wrapper);

    this.onClickBound = this.handleClick.bind(this);
    this.onMoveBound = this.handleMove.bind(this);
    this.onTouchBound = this.handleTouch.bind(this);
    this.canvas.addEventListener('click', this.onClickBound);
    this.canvas.addEventListener('mousemove', this.onMoveBound);
    this.canvas.addEventListener('touchend', this.onTouchBound, { passive: true });
    this.canvas.style.cursor = 'default';

    // Re-layout once custom webfonts finish loading
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        if (this.lastHtml) {
          this.elements = this.parseToVirtual(this.lastHtml);
          this.schedulePaint();
        }
      }).catch(() => {});
    }
  }

  render(html: string): void {
    this.lastHtml = html;
    this.elements = this.parseToVirtual(html);
    this.a11yRegion.textContent = this.elements.map(el => el.text).filter(Boolean).join(' ');
    this.printNode.innerHTML = html;
    this.schedulePaint();
  }

  destroy(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.canvas.removeEventListener('click', this.onClickBound);
    this.canvas.removeEventListener('mousemove', this.onMoveBound);
    this.canvas.removeEventListener('touchend', this.onTouchBound);
    this.wrapper.remove();
    this.elements = [];
    this.imageCache.clear();
  }

  private schedulePaint(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.paint();
    });
  }

  private ensurePrintStyles(): void {
    if (document.getElementById('pw-print-style')) return;
    const s = document.createElement('style');
    s.id = 'pw-print-style';
    s.textContent = '@media print{canvas,.pw-hide-print{display:none!important}.pw-print-only{display:block!important}}';
    document.head.appendChild(s);
  }

  private parseToVirtual(html: string): VirtualElement[] {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const elements: VirtualElement[] = [];
    const padding = 20;
    let cursorY = padding;
    const maxWidth = this.canvas.width / this.dpr - padding * 2;

    const walk = (node: Node): void => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const base = DEFAULT_STYLES[tag] ?? DEFAULT_STYLES['p']!;
      const style: ElementStyle = {
        ...base,
        color: el.style.color || base.color,
        fontWeight: el.style.fontWeight || base.fontWeight,
      };
      const textAlign = (el.style.textAlign || 'left') as CanvasTextAlign;

      if (tag === 'br') {
        cursorY += style.fontSize * style.lineHeight;
        return;
      }

      if (tag === 'img') {
        const src = el.getAttribute('src') ?? '';
        const w = Math.min(maxWidth, Number(el.getAttribute('width')) || 240);
        const h = Number(el.getAttribute('height')) || 140;
        if (src) {
          this.loadImage(src);
          elements.push({ tag, text: el.getAttribute('alt') ?? '', x: padding, y: cursorY, width: w, height: h, style, imgSrc: src });
          cursorY += h + style.marginBottom;
        }
        return;
      }

      if (tag === 'table' || tag === 'tbody' || tag === 'thead') {
        for (const child of el.childNodes) walk(child);
        cursorY += 8;
        return;
      }

      if (tag === 'tr') {
        const cells = Array.from(el.children) as HTMLElement[];
        if (cells.length === 0) return;
        const colW = maxWidth / cells.length;
        cells.forEach((cell, idx) => {
          const cTag = cell.tagName.toLowerCase();
          const cs = DEFAULT_STYLES[cTag] ?? DEFAULT_STYLES['td']!;
          const txt = cell.textContent?.trim() ?? '';
          elements.push({ tag: cTag, text: txt, x: padding + idx * colW, y: cursorY, width: colW, height: cs.fontSize * cs.lineHeight, style: cs, textAlign });
        });
        cursorY += 24;
        return;
      }

      const text = el.textContent?.trim() ?? '';
      if (!text || el.querySelector('img,table,tr,p,h1,h2,h3,li')) {
        for (const child of el.childNodes) walk(child);
        return;
      }

      this.ctx.font = `${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
      const lines = this.wrapText(text, maxWidth);

      for (const line of lines) {
        const metrics = this.ctx.measureText(line);
        elements.push({
          tag,
          text: line,
          x: padding,
          y: cursorY,
          width: metrics.width,
          height: style.fontSize * style.lineHeight,
          style,
          textAlign,
          href: tag === 'a' ? el.getAttribute('href') ?? undefined : undefined,
        });
        cursorY += style.fontSize * style.lineHeight;
      }

      cursorY += style.marginBottom;
    };

    for (const child of doc.body.childNodes) walk(child);

    const totalHeight = Math.max(100, cursorY + padding);
    this.canvas.height = totalHeight * this.dpr;
    this.canvas.style.height = `${totalHeight}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    return elements;
  }

  private loadImage(src: string): void {
    if (this.imageCache.has(src)) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.imageCache.set(src, img);
      this.schedulePaint();
    };
    img.onerror = () => {
      this.imageCache.set(src, 'error');
      this.schedulePaint();
    };
    img.src = src;
  }

  private wrapText(text: string, maxWidth: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (this.ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [''];
  }

  private paint(): void {
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;
    this.ctx.clearRect(0, 0, w, h);
    this.ctx.fillStyle = '#fff';
    this.ctx.fillRect(0, 0, w, h);

    for (const el of this.elements) {
      if (el.tag === 'img' && el.imgSrc) {
        const cached = this.imageCache.get(el.imgSrc);
        if (cached && cached !== 'error') {
          this.ctx.drawImage(cached, el.x, el.y, el.width, el.height);
        } else {
          this.ctx.fillStyle = '#eee';
          this.ctx.fillRect(el.x, el.y, el.width, el.height);
          if (el.text) {
            this.ctx.fillStyle = '#666';
            this.ctx.font = '12px system-ui, sans-serif';
            this.ctx.fillText(el.text, el.x + 8, el.y + 8);
          }
        }
        continue;
      }

      const { style } = el;
      this.ctx.font = `${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
      this.ctx.fillStyle = style.color;
      this.ctx.textBaseline = 'top';
      this.ctx.textAlign = el.textAlign ?? 'left';
      const drawX =
        el.textAlign === 'center'
          ? w / 2
          : el.textAlign === 'right'
            ? w - 20
            : el.x;
      this.ctx.fillText(el.text, drawX, el.y);

      if (el.tag === 'a') {
        const metrics = this.ctx.measureText(el.text);
        this.ctx.strokeStyle = style.color;
        this.ctx.lineWidth = 1;
        this.ctx.beginPath();
        this.ctx.moveTo(el.x, el.y + style.fontSize + 2);
        this.ctx.lineTo(el.x + metrics.width, el.y + style.fontSize + 2);
        this.ctx.stroke();
      }
    }
  }

  private hitTest(clientX: number, clientY: number): VirtualElement | undefined {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return this.elements.find(el => x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height);
  }

  private handleMove(e: MouseEvent): void {
    const hit = this.hitTest(e.clientX, e.clientY);
    this.canvas.style.cursor = hit?.href ? 'pointer' : 'default';
  }

  private handleClick(e: MouseEvent): void {
    const el = this.hitTest(e.clientX, e.clientY);
    if (!el) return;
    if (el.href) {
      window.location.href = el.href;
      return;
    }
    el.onClick?.();
  }

  private handleTouch(e: TouchEvent): void {
    const touch = e.changedTouches[0];
    if (!touch) return;
    const el = this.hitTest(touch.clientX, touch.clientY);
    if (el?.href) window.location.href = el.href;
  }
}
