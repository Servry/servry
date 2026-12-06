// SPDX-License-Identifier: AGPL-3.0-or-later
// Where attachment contents live: S3-compatible object storage, or a folder on disk for a single machine.
// The database holds only the metadata (the `attachment` table); see attachments/routes.ts.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { amzDate, sha256Hex, signV4 } from './sigv4.ts';

export interface BlobStore {
  /** A short description for the log, without secrets. */
  readonly describe: string;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** The contents, or null when the key does not exist. */
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

/** Storage keys are made by Servry: lowercase letters, digits, dashes and slashes, no dot segments. */
const KEY = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;

function checkKey(key: string): void {
  if (!KEY.test(key) || key.length > 200) throw new Error('Invalid storage key');
}

export class DiskStore implements BlobStore {
  readonly root: string;
  readonly describe: string;

  constructor(dir: string) {
    this.root = resolve(dir);
    this.describe = `disk (${this.root})`;
  }

  private path(key: string): string {
    checkKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return p;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(join(p, '..'), { recursive: true, mode: 0o700 });
    // Write to a temporary name first, so a crash never leaves half a file under the real key.
    const tmp = `${p}.${randomUUID()}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, p);
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

export interface S3Options {
  /** Base URL of the S3 API, for example https://s3.eu-central-1.amazonaws.com or http://seaweedfs:8333. */
  endpoint: string;
  bucket: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Prefix for every key, for example servry/. */
  prefix?: string;
  /** For tests. */
  clock?: () => Date;
  fetch?: typeof fetch;
}

/** S3 with path-style addressing (endpoint/bucket/key), which every S3-compatible server supports. */
export class S3Store implements BlobStore {
  readonly describe: string;
  private opts: S3Options;
  private base: URL;

  constructor(opts: S3Options) {
    this.base = new URL(opts.endpoint);
    if (this.base.protocol !== 'https:' && this.base.protocol !== 'http:') throw new Error('The S3 endpoint must be an http(s) URL');
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(opts.bucket)) throw new Error('Invalid S3 bucket name');
    if (opts.prefix && !/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/.test(opts.prefix)) throw new Error('The S3 prefix must be path segments ending in /');
    this.opts = opts;
    this.describe = `S3 (${this.base.origin}, bucket ${opts.bucket})`;
  }

  private async request(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Buffer, contentType?: string): Promise<Response> {
    checkKey(key);
    const basePath = this.base.pathname.replace(/\/+$/, '');
    const path = `${basePath}/${this.opts.bucket}/${this.opts.prefix ?? ''}${key}`;
    const when = amzDate((this.opts.clock ?? (() => new Date()))());
    const payloadHash = sha256Hex(body ?? '');
    const headers: Record<string, string> = {
      host: this.base.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': when,
    };
    if (contentType) headers['content-type'] = contentType;
    const signed = signV4({
      method,
      path,
      headers,
      payloadHash,
      accessKeyId: this.opts.accessKeyId,
      secretAccessKey: this.opts.secretAccessKey,
      region: this.opts.region ?? 'us-east-1',
      amzDate: when,
    });
    const { host: _host, ...sent } = headers;
    const url = new URL(this.base.origin);
    url.pathname = path.split('/').map((s) => encodeURIComponent(s)).join('/');
    return (this.opts.fetch ?? fetch)(url, {
      method,
      headers: { ...sent, authorization: signed.authorization },
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  /** The status and the S3 error code only: the body may echo request details. */
  private async fail(op: string, res: Response): Promise<never> {
    const text = await res.text().catch(() => '');
    const code = /<Code>([A-Za-z]+)<\/Code>/.exec(text)?.[1];
    throw new Error(`S3 ${op} failed: HTTP ${res.status}${code ? ` ${code}` : ''}`);
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const res = await this.request('PUT', key, data, contentType);
    if (!res.ok) await this.fail('PUT', res);
    await res.arrayBuffer();
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await this.request('GET', key);
    if (res.status === 404) {
      await res.arrayBuffer();
      return null;
    }
    if (!res.ok) await this.fail('GET', res);
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const res = await this.request('DELETE', key);
    if (!res.ok && res.status !== 404) await this.fail('DELETE', res);
    await res.arrayBuffer();
  }
}

export interface AttachmentsConfig {
  store: BlobStore;
  /** Largest upload in bytes. */
  maxBytes: number;
}

export const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

/** A secret from the variable itself or, with the _FILE suffix, from a file (Kubernetes and Compose secrets). */
function secret(env: Record<string, string | undefined>, name: string): string | undefined {
  const file = env[`${name}_FILE`];
  if (file) return readFileSync(file, 'utf8').trim();
  return env[name] || undefined;
}

export class AttachmentsConfigError extends Error {}

/**
 * Reads the attachment storage from the environment. S3 when SERVRY_ATTACHMENTS_S3_BUCKET is set, otherwise a folder
 * when SERVRY_ATTACHMENTS_DIR is set, otherwise `fallbackDir` (or no attachments at all when that is undefined too).
 */
export function attachmentsFromEnv(env: Record<string, string | undefined>, fallbackDir?: string): AttachmentsConfig | null {
  const raw = env.SERVRY_ATTACHMENTS_MAX_BYTES;
  const maxBytes = raw ? Number(raw) : DEFAULT_MAX_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new AttachmentsConfigError('SERVRY_ATTACHMENTS_MAX_BYTES must be a positive whole number');
  const bucket = env.SERVRY_ATTACHMENTS_S3_BUCKET;
  if (bucket) {
    const endpoint = env.SERVRY_ATTACHMENTS_S3_ENDPOINT;
    const accessKeyId = secret(env, 'SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID');
    const secretAccessKey = secret(env, 'SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY');
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new AttachmentsConfigError(
        'S3 attachments need SERVRY_ATTACHMENTS_S3_ENDPOINT, SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID and SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY (or _FILE)',
      );
    }
    try {
      return {
        maxBytes,
        store: new S3Store({ endpoint, bucket, region: env.SERVRY_ATTACHMENTS_S3_REGION || undefined, accessKeyId, secretAccessKey, prefix: env.SERVRY_ATTACHMENTS_S3_PREFIX || undefined }),
      };
    } catch (err) {
      throw new AttachmentsConfigError((err as Error).message);
    }
  }
  const dir = env.SERVRY_ATTACHMENTS_DIR || fallbackDir;
  return dir ? { maxBytes, store: new DiskStore(dir) } : null;
}
