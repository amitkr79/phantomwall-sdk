import { createHash } from 'crypto';

interface TLSSocket {
  encrypted?: boolean;
  getCipher?: () => { name: string; standardName: string; version: string } | null;
  getProtocol?: () => string | null;
  getPeerCertificate?: () => unknown;
  alpnProtocol?: string | false;
}

// JA4 fingerprint: TLS version + cipher suites + extensions + ALPN
// Simplified extraction from Node's TLS socket info
export function extractJA4Fingerprint(socket?: TLSSocket | null): string | null {
  if (!socket || !socket.encrypted) return null;

  const parts: string[] = [];

  // TLS version
  const protocol = socket.getProtocol?.();
  if (protocol) {
    parts.push(mapProtocolVersion(protocol));
  } else {
    parts.push('00');
  }

  // Cipher info
  const cipher = socket.getCipher?.();
  if (cipher) {
    parts.push(cipher.standardName ?? cipher.name);
  } else {
    parts.push('unknown');
  }

  // ALPN
  if (socket.alpnProtocol && typeof socket.alpnProtocol === 'string') {
    parts.push(socket.alpnProtocol);
  } else {
    parts.push('none');
  }

  if (parts.length < 2) return null;

  const raw = parts.join('_');
  return createHash('md5').update(raw).digest('hex');
}

function mapProtocolVersion(protocol: string): string {
  switch (protocol) {
    case 'TLSv1.3': return '13';
    case 'TLSv1.2': return '12';
    case 'TLSv1.1': return '11';
    case 'TLSv1':   return '10';
    default:         return '00';
  }
}
