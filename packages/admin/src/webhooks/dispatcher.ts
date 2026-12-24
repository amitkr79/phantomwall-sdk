import { createHmac, timingSafeEqual } from 'crypto';

export type WebhookEventType =
  | 'block'
  | 'poison'
  | 'challenge_failed'
  | 'watermark_detected'
  | 'high_threat';

export type WebhookTargetType = 'custom' | 'slack' | 'discord' | 'pagerduty';

export interface WebhookTarget {
  id: string;
  url: string;
  type?: WebhookTargetType;
  secret: string;
  events: WebhookEventType[];
  routingKey?: string;
}

export interface WebhookPayload {
  event: WebhookEventType;
  timestamp: string;
  sessionId: string;
  threatLevel: string;
  details: Record<string, unknown>;
}

export interface DeadLetterEntry {
  targetId: string;
  url: string;
  payload: WebhookPayload;
  attempts: number;
  lastError: string;
  failedAt: number;
}

export interface WebhookDispatcherOptions {
  /** Retry delays in ms. Default: [1000, 10000, 60000]. */
  retryDelaysMs?: number[];
  /** Custom fetch implementation (handy for testing). */
  fetchFn?: typeof fetch;
}

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

export function verifyWebhookSignature(secret: string, body: string, header: string): boolean {
  const expected = signWebhookPayload(secret, body);
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function formatForTarget(target: WebhookTarget, payload: WebhookPayload): Record<string, unknown> {
  const summary = `[Phantomwall] ${payload.event.toUpperCase()} — session=${payload.sessionId} level=${payload.threatLevel}`;

  switch (target.type) {
    case 'slack':
      return { text: summary, attachments: [{ text: JSON.stringify(payload.details) }] };
    case 'discord':
      return { content: summary };
    case 'pagerduty':
      return {
        routing_key: target.routingKey ?? '',
        event_action: 'trigger',
        payload: {
          summary,
          severity: payload.event === 'block' || payload.event === 'high_threat' ? 'critical' : 'warning',
          source: 'phantomwall',
          custom_details: payload.details,
        },
      };
    default:
      return payload as unknown as Record<string, unknown>;
  }
}

export class WebhookDispatcher {
  private readonly targets: WebhookTarget[];
  private readonly retryDelaysMs: number[];
  private readonly fetchFn: typeof fetch;
  private readonly deadLetters: DeadLetterEntry[] = [];

  constructor(targets: WebhookTarget[], options: WebhookDispatcherOptions = {}) {
    this.targets = targets;
    this.retryDelaysMs = options.retryDelaysMs ?? [1000, 10_000, 60_000];
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async dispatch(payload: WebhookPayload): Promise<{ delivered: number; failed: number }> {
    let delivered = 0;
    let failed = 0;

    const matching = this.targets.filter(t => t.events.includes(payload.event));
    for (const target of matching) {
      const ok = await this.sendWithRetry(target, payload);
      if (ok) delivered++;
      else failed++;
    }

    return { delivered, failed };
  }

  getDeadLetters(): readonly DeadLetterEntry[] {
    return this.deadLetters;
  }

  private async sendWithRetry(target: WebhookTarget, payload: WebhookPayload): Promise<boolean> {
    const body = JSON.stringify(formatForTarget(target, payload));
    const signature = signWebhookPayload(target.secret, body);
    let lastError = 'unknown';

    for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt++) {
      try {
        const res = await this.fetchFn(target.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Phantomwall-Signature': signature,
          },
          body,
        });
        if (res.ok) return true;
        lastError = `HTTP ${res.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }

      if (attempt < this.retryDelaysMs.length) {
        const delay = this.retryDelaysMs[attempt]!;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      }
    }

    this.deadLetters.push({
      targetId: target.id,
      url: target.url,
      payload,
      attempts: this.retryDelaysMs.length + 1,
      lastError,
      failedAt: Date.now(),
    });
    return false;
  }
}
