// SPDX-License-Identifier: AGPL-3.0-or-later
// AWS Signature Version 4 for S3-compatible object storage (AWS S3, MinIO, SeaweedFS, Ceph RGW, Garage, ...).
// Header-based signing with the payload hash in x-amz-content-sha256, as described in
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html. The tests use the examples there.

import { createHash, createHmac } from 'node:crypto';

export interface SignInput {
  method: string;
  /** Path as sent, for example /bucket/some%20key: each segment is encoded once here. */
  path: string;
  /** Query parameters, unencoded. */
  query?: Array<[string, string]>;
  /** Headers to sign; host and x-amz-date must be among them. */
  headers: Record<string, string>;
  /** Hex SHA-256 of the body, as in x-amz-content-sha256. */
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  /** Timestamp as YYYYMMDD'T'HHMMSS'Z', the same as the x-amz-date header. */
  amzDate: string;
}

export interface Signed {
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
  authorization: string;
}

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();

/** URI encoding as SigV4 wants it: RFC 3986 unreserved characters stay, everything else becomes %XX. */
export function uriEncode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Encodes each segment of a path, keeping the slashes. S3 does not normalise or double-encode paths. */
export function encodePath(path: string): string {
  return path
    .split('/')
    .map((seg) => uriEncode(seg))
    .join('/');
}

export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function signV4(input: SignInput): Signed {
  const service = input.service ?? 's3';
  const date = input.amzDate.slice(0, 8);
  const scope = `${date}/${input.region}/${service}/aws4_request`;
  const headers = Object.entries(input.headers)
    .map(([k, v]) => [k.toLowerCase().trim(), String(v).trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signedHeaders = headers.map(([k]) => k).join(';');
  const query = (input.query ?? [])
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalRequest = [
    input.method.toUpperCase(),
    encodePath(input.path),
    query,
    headers.map(([k, v]) => `${k}:${v}\n`).join(''),
    signedHeaders,
    input.payloadHash,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', input.amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${input.secretAccessKey}`, date);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  return {
    canonicalRequest,
    stringToSign,
    signature,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
