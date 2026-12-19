import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

export function verifiedTlsOptions(
  host: string,
  hostVariable: string,
  caFile: string | undefined,
  caVariable: string,
): { rejectUnauthorized: true; ca?: string } {
  // mysql2 uses the DNS host for SNI and its explicit identity check.
  const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i;
  if (isIP(host) || !dnsName.test(host)) {
    throw new Error(`${hostVariable} must provide a DNS hostname when TLS is enabled`);
  }

  if (caFile === undefined) {
    return { rejectUnauthorized: true };
  }

  try {
    const ca = readFileSync(caFile, 'utf8');
    const pem = /-----BEGIN CERTIFICATE-----\s+[\w+/=\s]+?-----END CERTIFICATE-----/g;
    const certificates = ca.match(pem);
    if (!certificates || ca.replace(pem, '').trim() ||
        !certificates.every((certificate) => new X509Certificate(certificate).ca)) {
      throw new Error('Expected a PEM bundle of CA certificates');
    }

    return { rejectUnauthorized: true, ca };
  } catch {
    throw new Error(`${caVariable} must point to a readable, non-empty PEM bundle of CA certificates`);
  }
}
