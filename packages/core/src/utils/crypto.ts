import { createHash, createHmac, randomBytes } from 'crypto';

export function generateSessionId(): string {
  return randomBytes(16).toString('hex');
}

export function generateSeed(): string {
  return randomBytes(32).toString('hex');
}

export function hash(data: string, algorithm = 'sha256'): string {
  return createHash(algorithm).update(data).digest('hex');
}

export function hmac(data: string, key: string): string {
  return createHmac('sha256', key).update(data).digest('hex');
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  let result = 0;
  for (let i = 0; i < bufA.length; i++) {
    result |= bufA[i]! ^ bufB[i]!;
  }
  return result === 0;
}
