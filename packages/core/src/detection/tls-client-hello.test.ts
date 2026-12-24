import { describe, it, expect } from 'vitest';
import {
  parseClientHello,
  parseClientHelloJA3,
  parseClientHelloJA4,
} from './tls-client-hello';

function buildSampleClientHello(): Uint8Array {
  // Construct a valid TLS 1.3 ClientHello record with GREASE, SNI, supported_groups,
  // ec_point_formats, ALPN ("h2"), and supported_versions (TLS 1.3 = 0x0304).
  const extSni = [0x00, 0x00, 0x00, 0x0e, 0x00, 0x0c, 0x00, 0x00, 0x09, ...Array.from('example.c').map(c => c.charCodeAt(0))];
  const extGroups = [0x00, 0x0a, 0x00, 0x06, 0x00, 0x04, 0x00, 0x1d, 0x00, 0x17];
  const extEcPoints = [0x00, 0x0b, 0x00, 0x02, 0x01, 0x00];
  const extAlpn = [0x00, 0x10, 0x00, 0x05, 0x00, 0x03, 0x02, 0x68, 0x32]; // "h2"
  const extVersions = [0x00, 0x2b, 0x00, 0x05, 0x04, 0x0a, 0x0a, 0x03, 0x04]; // GREASE + TLS 1.3
  const extGrease = [0x2a, 0x2a, 0x00, 0x00];

  const exts = [...extGrease, ...extSni, ...extGroups, ...extEcPoints, ...extAlpn, ...extVersions];
  const ciphers = [0x0a, 0x0a, 0x13, 0x01, 0x13, 0x02, 0x13, 0x03]; // GREASE + 3 TLS 1.3 suites
  const body = [
    0x03, 0x03, // legacy version TLS 1.2
    ...new Array(32).fill(0xaa), // random
    0x00, // session ID len
    0x00, ciphers.length, ...ciphers,
    0x01, 0x00, // compression methods
    (exts.length >> 8) & 0xff, exts.length & 0xff, ...exts,
  ];
  const handshake = [
    0x01, // ClientHello
    (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff,
    ...body,
  ];
  const record = [
    0x16, 0x03, 0x01,
    (handshake.length >> 8) & 0xff, handshake.length & 0xff,
    ...handshake,
  ];
  return Uint8Array.from(record);
}

describe('TLS ClientHello binary parser (JA3 & JA4)', () => {
  it('parses TLS 1.3 ClientHello fields and strips GREASE values', () => {
    const parsed = parseClientHello(buildSampleClientHello());
    expect(parsed).not.toBeNull();
    expect(parsed!.tlsVersion).toBe(0x0304);
    expect(parsed!.hasSni).toBe(true);
    expect(parsed!.alpn).toBe('h2');
    expect(parsed!.cipherSuites).toEqual([0x1301, 0x1302, 0x1303]);
    expect(parsed!.supportedGroups).toEqual([0x001d, 0x0017]);
    expect(parsed!.ecPointFormats).toEqual([0]);
    expect(parsed!.extensions).not.toContain(0x2a2a);
  });

  it('computes a valid JA3 string and 32-char MD5 digest', () => {
    const res = parseClientHelloJA3(buildSampleClientHello());
    expect(res).not.toBeNull();
    expect(res!.ja3String).toMatch(/^772,4865-4866-4867,/);
    expect(res!.ja3Hash).toMatch(/^[0-9a-f]{32}$/);
  });

  it('computes a valid JA4 fingerprint following the t<ver><sni><cc><ec><alpn>_<h12>_<h12> format', () => {
    const ja4 = parseClientHelloJA4(buildSampleClientHello());
    expect(ja4).not.toBeNull();
    expect(ja4).toMatch(/^t13d0305h2_[0-9a-f]{12}_[0-9a-f]{12}$/);
  });

  it('returns null gracefully on truncated or non-ClientHello buffers', () => {
    expect(parseClientHello(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(parseClientHelloJA3(new Uint8Array(64))).toBeNull();
    expect(parseClientHelloJA4(new Uint8Array(64))).toBeNull();
  });
});
