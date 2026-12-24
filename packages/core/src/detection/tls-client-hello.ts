import { createHash } from 'crypto';

export interface ParsedClientHello {
  tlsVersion: number;
  hasSni: boolean;
  cipherSuites: number[];
  extensions: number[];
  supportedGroups: number[];
  ecPointFormats: number[];
  alpn: string;
}

export interface JA3Result {
  ja3String: string;
  ja3Hash: string;
}

function isGrease(val: number): boolean {
  return (val & 0x0f0f) === 0x0a0a;
}

/**
 * Parses a raw TLS ClientHello record (starting at TLS record byte 0x16)
 * or handshake message (starting at 0x01) into structured handshake fields.
 */
export function parseClientHello(buffer: Uint8Array): ParsedClientHello | null {
  if (buffer.length < 44) return null;

  let offset = 0;

  // Optional TLS Record Layer header: ContentType=0x16 (Handshake)
  if (buffer[offset] === 0x16) {
    if (buffer.length < 9) return null;
    offset += 5; // content type (1) + legacy version (2) + length (2)
  }

  // Handshake Type must be 0x01 (ClientHello)
  if (buffer[offset] !== 0x01) return null;
  offset += 4; // handshake type (1) + 24-bit length (3)

  if (offset + 34 > buffer.length) return null;

  // Legacy client version (2 bytes) + Random (32 bytes)
  const legacyVersion = (buffer[offset]! << 8) | buffer[offset + 1]!;
  offset += 34;

  // Session ID
  if (offset >= buffer.length) return null;
  const sessionIdLen = buffer[offset++]!;
  offset += sessionIdLen;
  if (offset + 2 > buffer.length) return null;

  // Cipher Suites
  const cipherLen = (buffer[offset]! << 8) | buffer[offset + 1]!;
  offset += 2;
  if (offset + cipherLen > buffer.length || cipherLen % 2 !== 0) return null;

  const cipherSuites: number[] = [];
  for (let i = 0; i < cipherLen; i += 2) {
    const suite = (buffer[offset + i]! << 8) | buffer[offset + i + 1]!;
    if (!isGrease(suite)) cipherSuites.push(suite);
  }
  offset += cipherLen;

  // Compression Methods
  if (offset >= buffer.length) return null;
  const compLen = buffer[offset++]!;
  offset += compLen;

  const extensions: number[] = [];
  const supportedGroups: number[] = [];
  const ecPointFormats: number[] = [];
  let hasSni = false;
  let alpn = '00';
  let tlsVersion = legacyVersion;

  // Extensions (optional)
  if (offset + 2 <= buffer.length) {
    const extTotalLen = (buffer[offset]! << 8) | buffer[offset + 1]!;
    offset += 2;
    const extEnd = Math.min(buffer.length, offset + extTotalLen);

    while (offset + 4 <= extEnd) {
      const extType = (buffer[offset]! << 8) | buffer[offset + 1]!;
      const extLen = (buffer[offset + 2]! << 8) | buffer[offset + 3]!;
      offset += 4;
      const dataEnd = offset + extLen;
      if (dataEnd > extEnd) break;

      if (!isGrease(extType)) {
        extensions.push(extType);
      }

      if (extType === 0x0000 && extLen > 0) {
        hasSni = true;
      } else if (extType === 0x000a && extLen >= 2) {
        // supported_groups (elliptic curves)
        const listLen = (buffer[offset]! << 8) | buffer[offset + 1]!;
        for (let i = 2; i + 1 < 2 + listLen && offset + i + 1 < dataEnd; i += 2) {
          const group = (buffer[offset + i]! << 8) | buffer[offset + i + 1]!;
          if (!isGrease(group)) supportedGroups.push(group);
        }
      } else if (extType === 0x000b && extLen >= 1) {
        // ec_point_formats
        const listLen = buffer[offset]!;
        for (let i = 1; i <= listLen && offset + i < dataEnd; i++) {
          ecPointFormats.push(buffer[offset + i]!);
        }
      } else if (extType === 0x0010 && extLen >= 3) {
        // ALPN: first protocol's first + last ASCII char (JA4 spec)
        const firstLen = buffer[offset + 2]!;
        if (firstLen > 0 && offset + 3 + firstLen <= dataEnd) {
          const firstChar = String.fromCharCode(buffer[offset + 3]!);
          const lastChar = String.fromCharCode(buffer[offset + 2 + firstLen]!);
          alpn = `${firstChar}${lastChar}`;
        }
      } else if (extType === 0x002b && extLen >= 1) {
        // supported_versions (TLS 1.3 negotiation)
        const listLen = buffer[offset]!;
        let maxVer = tlsVersion;
        for (let i = 1; i + 1 <= listLen && offset + i + 1 < dataEnd; i += 2) {
          const ver = (buffer[offset + i]! << 8) | buffer[offset + i + 1]!;
          if (!isGrease(ver) && ver > maxVer) maxVer = ver;
        }
        tlsVersion = maxVer;
      }

      offset = dataEnd;
    }
  }

  return {
    tlsVersion,
    hasSni,
    cipherSuites,
    extensions,
    supportedGroups,
    ecPointFormats,
    alpn,
  };
}

/**
 * Computes JA3 string and MD5 digest from a raw TLS ClientHello buffer.
 * Format: TLSVersion,Ciphers,Extensions,EllipticCurves,EllipticCurvePointFormats
 */
export function parseClientHelloJA3(buffer: Uint8Array): JA3Result | null {
  const parsed = parseClientHello(buffer);
  if (!parsed) return null;

  const ja3String = [
    parsed.tlsVersion,
    parsed.cipherSuites.join('-'),
    parsed.extensions.join('-'),
    parsed.supportedGroups.join('-'),
    parsed.ecPointFormats.join('-'),
  ].join(',');

  const ja3Hash = createHash('md5').update(ja3String).digest('hex');
  return { ja3String, ja3Hash };
}

function versionToJA4(version: number): string {
  switch (version) {
    case 0x0304:
      return '13';
    case 0x0303:
      return '12';
    case 0x0302:
      return '11';
    case 0x0301:
      return '10';
    default:
      return '00';
  }
}

function sha256Trunc12(input: string): string {
  if (!input) return '000000000000';
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

/**
 * Computes a JA4 fingerprint string from a raw TLS ClientHello buffer.
 * Format: t<ver><d|i><cipherCount><extCount><alpn>_<cipherHash12>_<extHash12>
 */
export function parseClientHelloJA4(buffer: Uint8Array): string | null {
  const parsed = parseClientHello(buffer);
  if (!parsed) return null;

  const ver = versionToJA4(parsed.tlsVersion);
  const sni = parsed.hasSni ? 'd' : 'i';
  const cipherCount = String(Math.min(99, parsed.cipherSuites.length)).padStart(2, '0');
  const extCount = String(Math.min(99, parsed.extensions.length)).padStart(2, '0');

  const sortedCiphers = [...parsed.cipherSuites]
    .sort((a, b) => a - b)
    .map(c => c.toString(16).padStart(4, '0'))
    .join(',');

  // Exclude SNI (0x0000) and ALPN (0x0010) from JA4 extension hash per spec
  const sortedExts = parsed.extensions
    .filter(e => e !== 0x0000 && e !== 0x0010)
    .sort((a, b) => a - b)
    .map(e => e.toString(16).padStart(4, '0'))
    .join(',');

  return `t${ver}${sni}${cipherCount}${extCount}${parsed.alpn}_${sha256Trunc12(sortedCiphers)}_${sha256Trunc12(sortedExts)}`;
}
