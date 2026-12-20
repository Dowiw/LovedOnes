import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export interface MediaReadStreamResult {
  stream: Readable;
  totalBytes: number;
}

export interface MediaBlobMeta {
  size: number;
  mtimeMs: number;
}

export interface MediaBlobStorage {
  readonly baseDir: string | null;
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  read(key: string, start?: number, end?: number): Promise<MediaReadStreamResult | null>;
  statSize(key: string): Promise<number | null>;
  statMeta?(key: string): Promise<MediaBlobMeta | null>;
  delete(key: string): Promise<void>;
  computeUsageBytes(): Promise<number>;
}

function sanitizeStorageKey(key: string): string {
  const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error('Invalid storage key');
  }
  return normalized;
}

function resolveDefaultAttachmentsDir(): string {
  const cwdCandidate = path.resolve(process.cwd(), 'infra', 'attachments');
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }
  const repoRootCandidate = path.resolve(process.cwd(), '..', '..', 'infra', 'attachments');
  if (fs.existsSync(repoRootCandidate)) {
    return repoRootCandidate;
  }
  return cwdCandidate;
}

/**
 * Default self-hosted persistent volume media storage (`ATTACHMENTS_DIR`).
 */
export class LocalDiskMediaStorage implements MediaBlobStorage {
  readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir ?? (process.env.ATTACHMENTS_DIR || resolveDefaultAttachmentsDir());
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafePath(key: string): string {
    const cleanKey = sanitizeStorageKey(key);
    const root = path.resolve(this.baseDir);
    const resolved = path.resolve(root, cleanKey);
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error('Invalid storage path traversal');
    }
    return resolved;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, data);
  }

  async statMeta(key: string): Promise<MediaBlobMeta | null> {
    const targetPath = this.resolveSafePath(key);
    try {
      const stat = await fs.promises.stat(targetPath);
      return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
    } catch {
      return null;
    }
  }

  async statSize(key: string): Promise<number | null> {
    const meta = await this.statMeta(key);
    return meta ? meta.size : null;
  }

  async read(
    key: string,
    start?: number,
    end?: number,
  ): Promise<MediaReadStreamResult | null> {
    const targetPath = this.resolveSafePath(key);
    try {
      const stat = await fs.promises.stat(targetPath);
      if (!stat.isFile()) return null;
      const streamOpts =
        typeof start === 'number' && typeof end === 'number' ? { start, end } : undefined;
      return {
        stream: fs.createReadStream(targetPath, streamOpts),
        totalBytes: stat.size,
      };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.promises.rm(targetPath, { force: true }).catch(() => {});
  }

  async computeUsageBytes(): Promise<number> {
    return sumDirectoryBytes(this.baseDir);
  }
}

export async function sumDirectoryBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await sumDirectoryBytes(fullPath);
      } else if (entry.isFile()) {
        const st = await fs.promises.stat(fullPath).catch(() => null);
        if (st) total += st.size;
      }
    }
  } catch {
    return 0;
  }
  return total;
}

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Uint8Array | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Optional S3-compatible object storage adapter for multi-replica / cloud deployments
 * without extra SDK dependencies (uses AWS Signature V4 over Node fetch).
 */
export class S3CompatibleMediaStorage implements MediaBlobStorage {
  readonly baseDir = null;

  constructor(private readonly config: S3StorageConfig) {}

  private buildSignedHeaders(params: {
    method: 'PUT' | 'GET' | 'HEAD' | 'DELETE';
    key: string;
    payloadHash: string;
    contentType?: string;
    range?: string;
  }): { url: string; headers: Record<string, string> } {
    const cleanKey = sanitizeStorageKey(params.key);
    const endpoint = new URL(this.config.endpoint);
    const host = endpoint.host;
    const objectPath = `${endpoint.pathname.replace(/\/+$/, '')}/${this.config.bucket}/${cleanKey}`;
    const url = `${endpoint.origin}${objectPath}`;

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);

    const headerMap: Record<string, string> = {
      host,
      'x-amz-content-sha256': params.payloadHash,
      'x-amz-date': amzDate,
    };
    if (params.contentType) {
      headerMap['content-type'] = params.contentType;
    }
    if (params.range) {
      headerMap['range'] = params.range;
    }

    const sortedKeys = Object.keys(headerMap).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [
      params.method,
      objectPath,
      '',
      canonicalHeaders,
      signedHeaders,
      params.payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/${this.config.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.config.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.config.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto
      .createHmac('sha256', kSigning)
      .update(stringToSign, 'utf8')
      .digest('hex');

    headerMap['authorization'] =
      `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return { url, headers: headerMap };
  }

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    const payloadHash = sha256Hex(data);
    const signed = this.buildSignedHeaders({
      method: 'PUT',
      key,
      payloadHash,
      contentType,
    });
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: Buffer.from(data),
    });
    if (!res.ok) {
      throw new Error(`S3 put failed (${res.status})`);
    }
  }

  async statMeta(key: string): Promise<MediaBlobMeta | null> {
    const signed = this.buildSignedHeaders({
      method: 'HEAD',
      key,
      payloadHash: sha256Hex(''),
    });
    const res = await fetch(signed.url, { method: 'HEAD', headers: signed.headers });
    if (!res.ok) return null;
    const len = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (!Number.isFinite(len)) return null;
    const lm = res.headers.get('last-modified');
    const parsedMtime = lm ? Date.parse(lm) : Number.NaN;
    return { size: len, mtimeMs: Number.isFinite(parsedMtime) ? parsedMtime : Date.now() };
  }

  async statSize(key: string): Promise<number | null> {
    const meta = await this.statMeta(key);
    return meta ? meta.size : null;
  }

  async read(
    key: string,
    start?: number,
    end?: number,
  ): Promise<MediaReadStreamResult | null> {
    const totalBytes = await this.statSize(key);
    if (totalBytes === null) return null;
    const range =
      typeof start === 'number' && typeof end === 'number'
        ? `bytes=${start}-${end}`
        : undefined;
    const signed = this.buildSignedHeaders({
      method: 'GET',
      key,
      payloadHash: sha256Hex(''),
      range,
    });
    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
    if (!res.ok || !res.body) return null;
    return {
      stream: Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream),
      totalBytes,
    };
  }

  async delete(key: string): Promise<void> {
    const signed = this.buildSignedHeaders({
      method: 'DELETE',
      key,
      payloadHash: sha256Hex(''),
    });
    await fetch(signed.url, { method: 'DELETE', headers: signed.headers }).catch(() => {});
  }

  async computeUsageBytes(): Promise<number> {
    return 0;
  }
}

export function createMediaBlobStorage(customDir?: string): MediaBlobStorage {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    return new S3CompatibleMediaStorage({
      endpoint,
      bucket,
      region: process.env.S3_REGION?.trim() || 'us-east-1',
      accessKeyId,
      secretAccessKey,
    });
  }
  return new LocalDiskMediaStorage(customDir);
}
