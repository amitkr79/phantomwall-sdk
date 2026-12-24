export interface ContentShard {
  index: number;
  iv: string;         // base64-encoded IV
  ciphertext: string; // base64-encoded ciphertext
  authTag?: string;   // included in ciphertext for AES-GCM
}

export interface AssemblyResult {
  html: string;
  shardCount: number;
  assembledAt: number;
}

export interface AssembleOptions {
  cacheKey?: string;
  cacheTtlMs?: number;
  onShard?: (index: number, plaintext: string) => void;
}

export interface FetchShardOptions {
  url: string;
  body: unknown;
  signal?: AbortSignal;
  retries?: number;
}

/**
 * Fetches a shard with exponential backoff (100ms, 400ms, 1600ms) and AbortController support.
 */
export async function fetchShardWithRetry(opts: FetchShardOptions): Promise<Response> {
  const maxRetries = opts.retries ?? 3;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      throw new Error('shard_fetch_aborted');
    }
    try {
      const res = await fetch(opts.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts.body),
        signal: opts.signal,
      });
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      lastErr = err;
    }

    if (attempt < maxRetries) {
      const delayMs = 100 * Math.pow(4, attempt);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  throw lastErr ?? new Error('shard_fetch_failed');
}

export class FragmentAssembler {
  private decoder = new TextDecoder();

  static isSupported(): boolean {
    return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined';
  }

  async assemble(
    shards: ContentShard[],
    sessionKey: string,
    interactionHashes: string[],
    options?: AssembleOptions,
  ): Promise<AssemblyResult> {
    const cached = options?.cacheKey ? this.readCache(options.cacheKey) : null;
    if (cached) return cached;

    if (!FragmentAssembler.isSupported()) {
      throw new Error('WebCrypto SubtleCrypto unavailable');
    }

    const sorted = [...shards].sort((a, b) => a.index - b.index);
    const parts: string[] = [];

    for (let i = 0; i < sorted.length; i++) {
      const shard = sorted[i]!;
      const derivedKey = i === 0
        ? await this.deriveKey(sessionKey)
        : await this.deriveKey(sessionKey + (interactionHashes[i - 1] ?? ''));

      const plaintext = await this.decryptShard(shard, derivedKey);
      parts.push(plaintext);
      options?.onShard?.(shard.index, plaintext);
    }

    const result: AssemblyResult = {
      html: parts.join(''),
      shardCount: sorted.length,
      assembledAt: Date.now(),
    };

    if (options?.cacheKey) {
      this.writeCache(options.cacheKey, result, options.cacheTtlMs ?? 300_000);
    }

    return result;
  }

  private readCache(key: string): AssemblyResult | null {
    try {
      const raw = sessionStorage.getItem(`pw:frag:${key}`);
      if (!raw) return null;
      const entry = JSON.parse(raw) as { exp: number; data: AssemblyResult };
      if (Date.now() > entry.exp) {
        sessionStorage.removeItem(`pw:frag:${key}`);
        return null;
      }
      return entry.data;
    } catch {
      return null;
    }
  }

  private writeCache(key: string, data: AssemblyResult, ttlMs: number): void {
    try {
      sessionStorage.setItem(`pw:frag:${key}`, JSON.stringify({ exp: Date.now() + ttlMs, data }));
    } catch {
      // sessionStorage quota or privacy-mode restrictions are non-fatal
    }
  }

  private async deriveKey(material: string): Promise<CryptoKey> {
    const encoded = new TextEncoder().encode(material);
    const rawKey = await crypto.subtle.digest('SHA-256', encoded);

    return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, [
      'decrypt',
    ]);
  }

  private async decryptShard(
    shard: ContentShard,
    key: CryptoKey,
  ): Promise<string> {
    const iv = this.base64ToBuffer(shard.iv);
    const ciphertext = this.base64ToBuffer(shard.ciphertext);

    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext,
    );

    return this.decoder.decode(plainBuffer);
  }

  private base64ToBuffer(b64: string): ArrayBuffer {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }
}
