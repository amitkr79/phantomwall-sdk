import { timingSafeEqual } from 'crypto';
import type { AnalyticsEngine } from '../analytics/engine';

export interface AdminAllowlistEntry {
  id: string;
  type: 'ip' | 'cidr' | 'user-agent' | 'asn';
  value: string;
  reason: string;
}

export interface AdminRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface AdminResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface AdminSessionView {
  id: string;
  score: number;
  requestCount: number;
  signals?: string[];
  proofCount?: number;
}

export interface AdminRouterOptions {
  apiKey: string;
  analytics: AnalyticsEngine;
  basePath?: string;
  getSessions?: () => AdminSessionView[];
  getSession?: (id: string) => AdminSessionView | undefined;
  getConfig?: () => Record<string, unknown>;
  updateConfig?: (patch: Record<string, unknown>) => Record<string, unknown>;
}

const DEFAULT_BASE_PATH = '/__phantomwall/admin';

function checkApiKey(expected: string, headers: Record<string, string | string[] | undefined>): boolean {
  const auth = typeof headers['authorization'] === 'string' ? headers['authorization'] : '';
  const apiKeyHeader = typeof headers['x-api-key'] === 'string' ? headers['x-api-key'] : '';
  const candidate = apiKeyHeader || (auth.startsWith('Bearer ') ? auth.slice(7) : '');
  const a = Buffer.from(expected);
  const b = Buffer.from(candidate);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function json(statusCode: number, data: unknown): AdminResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}

/**
 * Framework-agnostic REST API & live event stream controller for Phantomwall Admin.
 */
export class AdminRouter {
  private readonly apiKey: string;
  private readonly analytics: AnalyticsEngine;
  private readonly basePath: string;
  private readonly allowlist: AdminAllowlistEntry[] = [];
  private readonly wsListeners = new Set<(event: Record<string, unknown>) => void>();
  private readonly getSessions: () => AdminSessionView[];
  private readonly getSession: (id: string) => AdminSessionView | undefined;
  private readonly getConfig: () => Record<string, unknown>;
  private readonly updateConfig: (patch: Record<string, unknown>) => Record<string, unknown>;
  private allowSeq = 0;

  constructor(options: AdminRouterOptions) {
    this.apiKey = options.apiKey;
    this.analytics = options.analytics;
    this.basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, '');
    this.getSessions = options.getSessions ?? (() => []);
    this.getSession = options.getSession ?? (() => undefined);
    this.getConfig = options.getConfig ?? (() => ({}));
    this.updateConfig = options.updateConfig ?? ((patch) => ({ ...this.getConfig(), ...patch }));
  }

  /** Subscribes a WebSocket/SSE client to real-time admin events. */
  subscribeStream(listener: (event: Record<string, unknown>) => void): () => void {
    this.wsListeners.add(listener);
    return () => this.wsListeners.delete(listener);
  }

  broadcast(event: Record<string, unknown>): void {
    for (const listener of this.wsListeners) {
      try {
        listener(event);
      } catch {
        // Never break broadcast loop on disconnected client
      }
    }
  }

  getAllowlist(): readonly AdminAllowlistEntry[] {
    return this.allowlist;
  }

  handle(req: AdminRequest): AdminResponse | null {
    const [rawPath, queryString] = req.url.split('?');
    if (!rawPath || !rawPath.startsWith(this.basePath)) return null;

    if (!checkApiKey(this.apiKey, req.headers)) {
      return json(401, { error: 'unauthorized' });
    }

    const path = rawPath.slice(this.basePath.length) || '/';
    const params = new URLSearchParams(queryString ?? '');
    const method = req.method.toUpperCase();

    if (method === 'GET' && path === '/sessions') {
      return json(200, { sessions: this.getSessions() });
    }

    if (method === 'GET' && path.startsWith('/sessions/')) {
      const id = path.slice('/sessions/'.length);
      const session = this.getSession(id);
      return session ? json(200, session) : json(404, { error: 'session_not_found' });
    }

    if (method === 'GET' && path === '/threats') {
      return json(
        200,
        this.analytics.getThreats({
          page: Number(params.get('page')) || 1,
          limit: Number(params.get('limit')) || 25,
          action: params.get('action') ?? undefined,
        }),
      );
    }

    if (method === 'GET' && path === '/config') {
      return json(200, { config: this.getConfig(), allowlist: this.allowlist });
    }

    if (method === 'PUT' && path === '/config') {
      const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : null;
      if (!body) return json(400, { error: 'invalid_body' });
      return json(200, { config: this.updateConfig(body) });
    }

    if (method === 'POST' && path === '/allowlist') {
      const body = typeof req.body === 'object' && req.body !== null ? (req.body as Partial<AdminAllowlistEntry>) : null;
      if (!body?.type || !body.value) return json(400, { error: 'missing_type_or_value' });
      const entry: AdminAllowlistEntry = {
        id: `al_${++this.allowSeq}`,
        type: body.type,
        value: body.value,
        reason: body.reason ?? 'admin',
      };
      this.allowlist.push(entry);
      return json(201, entry);
    }

    if (method === 'DELETE' && path.startsWith('/allowlist/')) {
      const id = path.slice('/allowlist/'.length);
      const idx = this.allowlist.findIndex(e => e.id === id);
      if (idx === -1) return json(404, { error: 'not_found' });
      this.allowlist.splice(idx, 1);
      return json(200, { deleted: id });
    }

    if (method === 'POST' && path === '/false-positive') {
      const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : null;
      if (!body || typeof body.sessionId !== 'string' || typeof body.url !== 'string') {
        return json(400, { error: 'invalid_body' });
      }
      const report = this.analytics.reportFalsePositive({
        sessionId: body.sessionId,
        url: body.url,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
      });
      return json(201, report);
    }

    if (method === 'GET' && path === '/analytics') {
      const format = params.get('format') === 'csv' ? 'csv' : 'json';
      const body = this.analytics.exportAnalytics(format);
      return {
        statusCode: 200,
        headers: { 'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json' },
        body,
      };
    }

    if (method === 'GET' && path === '/watermarks') {
      return json(200, { hits: this.analytics.getWatermarkHits() });
    }

    if (method === 'GET' && path === '/poison') {
      return json(200, this.analytics.getPoisonMetrics());
    }

    if (method === 'DELETE' && path.startsWith('/gdpr/')) {
      const id = decodeURIComponent(path.slice('/gdpr/'.length));
      const deletedCount = this.analytics.deleteSubjectData(id);
      return json(200, { deletedCount });
    }

    return json(404, { error: 'not_found' });
  }
}
