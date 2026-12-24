import { h3Phantomwall, type H3Event } from './h3';
import type { PhantomwallMiddlewareOptions } from '../middleware/phantomwall-middleware';

/**
 * Nuxt 3 / Nitro server middleware adapter (delegates to h3).
 * Place in `server/middleware/phantomwall.ts` inside your Nuxt app.
 */
export function nuxtPhantomwall(options?: PhantomwallMiddlewareOptions): (event: H3Event) => Promise<unknown> {
  return h3Phantomwall(options);
}
