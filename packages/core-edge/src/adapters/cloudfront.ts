import { EdgePhantomwall, type EdgeConfig } from '../index';

export interface CloudFrontRequestEvent {
  request: {
    headers: Record<string, { value: string } | Array<{ key: string; value: string }>>;
    uri: string;
    method: string;
  };
}

/**
 * AWS CloudFront Functions / Lambda@Edge viewer-request adapter.
 */
export function createCloudFrontHandler(config?: EdgeConfig) {
  const engine = new EdgePhantomwall(config);

  return function handler(event: CloudFrontRequestEvent) {
    const flat: Record<string, string> = {};
    for (const [k, v] of Object.entries(event.request.headers)) {
      flat[k.toLowerCase()] = Array.isArray(v) ? v[0]?.value ?? '' : v.value;
    }

    const assessment = engine.evaluateHeaders(flat);
    if (assessment.action === 'block') {
      return {
        statusCode: 403,
        statusDescription: 'Forbidden',
        headers: {
          'content-type': { value: 'text/plain' },
          'x-phantomwall-score': { value: String(assessment.score) },
          'x-phantomwall-action': { value: 'block' },
        },
        body: 'Forbidden',
      };
    }

    return event.request;
  };
}
