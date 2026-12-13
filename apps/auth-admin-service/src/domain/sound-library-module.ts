import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  SoundLibraryStatus,
  UISFX_ATTRIBUTION,
  UISFX_PACK_IDS,
  UisfxPackId,
} from '@loved-ones/shared';
import { DomainError } from '@loved-ones/shared/auth';

export interface SoundLibraryMetadata {
  version: string;
  packs: string[];
  totalBytes: number;
  fileCount: number;
  downloadedAt: string;
}

export interface SoundPackDownloader {
  downloadAndExtract(
    destDir: string,
    onProgress: (pct: number) => void,
  ): Promise<SoundLibraryMetadata>;
}

export interface SoundLibraryModuleOptions {
  soundDir?: string;
  tarballUrl?: string;
  downloader?: SoundPackDownloader;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) => void;
}

const VALID_PACK_SET = new Set<string>(UISFX_PACK_IDS);
const VALID_FILENAME_RE = /^[a-z0-9-]+\.(mp3|ogg)$/;
const METADATA_FILENAME = 'sound-library.json';

function isTarEntryAudioOrManifest(entryPath: string): {
  kind: 'manifest' | 'audio';
  relPath: string;
} | null {
  const normalized = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized.includes('..') || path.isAbsolute(normalized)) {
    return null;
  }
  if (normalized === 'package/manifest.json') {
    return { kind: 'manifest', relPath: 'manifest.json' };
  }
  const match = /^package\/sounds\/([a-z0-9-]+)\/([a-z0-9-]+\.(mp3|ogg))$/.exec(normalized);
  if (match && VALID_PACK_SET.has(match[1]!)) {
    return {
      kind: 'audio',
      relPath: path.join('sounds', match[1]!, match[2]!),
    };
  }
  return null;
}

/**
 * Pure Node POSIX ustar parser for extracting selected assets from the npm `.tgz` archive
 * without spawning external shell binaries.
 */
export function extractUisfxTarballBuffer(
  gzipBuffer: Buffer,
  destDir: string,
): SoundLibraryMetadata {
  const tarBuf = zlib.gunzipSync(gzipBuffer);
  const packsFound = new Set<string>();
  let totalBytes = 0;
  let fileCount = 0;
  let version: string = UISFX_ATTRIBUTION.version;

  let offset = 0;
  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    if (header.every((b) => b === 0)) {
      break;
    }

    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefixRaw = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;
    const sizeOctal = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeOctal ? Number.parseInt(sizeOctal, 8) : 0;
    const typeFlag = header[156];

    const dataOffset = offset;
    const paddedSize = Math.ceil(Math.max(0, size) / 512) * 512;
    offset += paddedSize;

    // Type '0' or '\0' indicates a regular file
    if (typeFlag !== 0 && typeFlag !== 48) {
      continue;
    }
    if (!Number.isFinite(size) || size < 0 || dataOffset + size > tarBuf.length) {
      continue;
    }

    const target = isTarEntryAudioOrManifest(fullName);
    if (!target) {
      continue;
    }

    const outPath = path.join(destDir, target.relPath);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const slice = tarBuf.subarray(dataOffset, dataOffset + size);
    fs.writeFileSync(outPath, slice);

    if (target.kind === 'manifest') {
      try {
        const parsed = JSON.parse(slice.toString('utf8')) as { version?: unknown };
        if (typeof parsed.version === 'string' && parsed.version.trim()) {
          version = parsed.version.trim();
        }
      } catch {
        // Keep default version string if manifest JSON parses unexpectedly
      }
    } else {
      const packName = target.relPath.split(path.sep)[1];
      if (packName) {
        packsFound.add(packName);
      }
      totalBytes += size;
      fileCount += 1;
    }
  }

  return {
    version,
    packs: UISFX_PACK_IDS.filter((p) => packsFound.has(p)),
    totalBytes,
    fileCount,
    downloadedAt: new Date().toISOString(),
  };
}

function createDefaultNpmDownloader(tarballUrl: string): SoundPackDownloader {
  return {
    async downloadAndExtract(destDir, onProgress) {
      onProgress(10);
      const res = await fetch(tarballUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch UI SFX archive (${res.status} ${res.statusText})`);
      }
      onProgress(40);
      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      onProgress(65);
      const stagingDir = `${destDir}.tmp-${Date.now()}`;
      fs.rmSync(stagingDir, { recursive: true, force: true });
      fs.mkdirSync(stagingDir, { recursive: true });
      try {
        const metadata = extractUisfxTarballBuffer(buffer, stagingDir);
        if (metadata.fileCount === 0 || metadata.packs.length === 0) {
          throw new Error('Downloaded UI SFX archive contained no audio packs');
        }
        onProgress(90);
        fs.rmSync(destDir, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(destDir), { recursive: true });
        fs.renameSync(stagingDir, destDir);
        fs.writeFileSync(
          path.join(destDir, METADATA_FILENAME),
          JSON.stringify(metadata, null, 2),
        );
        onProgress(100);
        return metadata;
      } catch (err) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
        throw err;
      }
    },
  };
}

export class SoundLibraryModule {
  readonly soundDir: string;
  private readonly downloader: SoundPackDownloader;
  private readonly onLog?: SoundLibraryModuleOptions['onLog'];
  private activeJobPromise: Promise<SoundLibraryMetadata> | null = null;
  private progressPct = 0;
  private lastError: string | null = null;

  constructor(options: SoundLibraryModuleOptions = {}) {
    const cwdTilesDir = path.resolve(process.cwd(), 'infra', 'tiles');
    const repoRootTilesDir = path.resolve(process.cwd(), '..', '..', 'infra', 'tiles');
    const defaultTilesDir =
      process.env.TILES_DIR ?? (fs.existsSync(cwdTilesDir) ? cwdTilesDir : repoRootTilesDir);
    this.soundDir =
      options.soundDir ??
      process.env.SOUND_LIBRARY_DIR ??
      path.join(defaultTilesDir, 'sound-library');
    const tarballUrl =
      options.tarballUrl ?? process.env.UISFX_TARBALL_URL ?? UISFX_ATTRIBUTION.npmTarballUrl;
    this.downloader = options.downloader ?? createDefaultNpmDownloader(tarballUrl);
    this.onLog = options.onLog;
  }

  private readMetadata(): SoundLibraryMetadata | null {
    try {
      const raw = fs.readFileSync(path.join(this.soundDir, METADATA_FILENAME), 'utf8');
      const parsed = JSON.parse(raw) as Partial<SoundLibraryMetadata>;
      if (
        typeof parsed.downloadedAt === 'string' &&
        Array.isArray(parsed.packs) &&
        typeof parsed.totalBytes === 'number' &&
        typeof parsed.fileCount === 'number' &&
        parsed.fileCount > 0
      ) {
        return {
          version: typeof parsed.version === 'string' ? parsed.version : UISFX_ATTRIBUTION.version,
          packs: parsed.packs.filter((p): p is string => typeof p === 'string' && VALID_PACK_SET.has(p)),
          totalBytes: parsed.totalBytes,
          fileCount: parsed.fileCount,
          downloadedAt: parsed.downloadedAt,
        };
      }
    } catch {
      // No metadata present on disk
    }
    return null;
  }

  getStatus(enabledPolicy: boolean): SoundLibraryStatus {
    const meta = this.readMetadata();
    if (this.activeJobPromise) {
      return {
        status: 'downloading',
        enabled: enabledPolicy,
        downloaded: Boolean(meta),
        packs: meta?.packs ?? [],
        totalBytes: meta?.totalBytes ?? 0,
        fileCount: meta?.fileCount ?? 0,
        downloadedAt: meta?.downloadedAt ?? null,
        progressPct: this.progressPct,
        error: null,
        version: meta?.version ?? null,
      };
    }
    if (meta) {
      return {
        status: 'ready',
        enabled: enabledPolicy,
        downloaded: true,
        packs: meta.packs,
        totalBytes: meta.totalBytes,
        fileCount: meta.fileCount,
        downloadedAt: meta.downloadedAt,
        progressPct: 100,
        error: null,
        version: meta.version,
      };
    }
    return {
      status: this.lastError ? 'error' : 'not_downloaded',
      enabled: enabledPolicy,
      downloaded: false,
      packs: [],
      totalBytes: 0,
      fileCount: 0,
      downloadedAt: null,
      progressPct: 0,
      error: this.lastError,
      version: null,
    };
  }

  async startDownload(enabledPolicy: boolean): Promise<SoundLibraryStatus> {
    if (this.activeJobPromise) {
      return this.getStatus(enabledPolicy);
    }

    this.lastError = null;
    this.progressPct = 5;
    this.activeJobPromise = (async () => {
      try {
        const meta = await this.downloader.downloadAndExtract(this.soundDir, (pct) => {
          this.progressPct = Math.max(0, Math.min(100, Math.round(pct)));
        });
        fs.mkdirSync(this.soundDir, { recursive: true });
        fs.writeFileSync(
          path.join(this.soundDir, METADATA_FILENAME),
          JSON.stringify(meta, null, 2),
        );
        this.progressPct = 100;
        this.onLog?.(
          'info',
          `Downloaded UI SFX v${meta.version} (${meta.packs.length} packs, ${meta.fileCount} files, ${(meta.totalBytes / (1024 * 1024)).toFixed(2)} MB)`,
          {
            action: 'admin.sound_library_downloaded',
            packsCount: meta.packs.length,
            fileCount: meta.fileCount,
            totalBytes: meta.totalBytes,
          },
        );
        return meta;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to download UI SFX packs';
        this.lastError = message;
        this.onLog?.('error', `UI SFX download failed: ${message}`, {
          action: 'admin.sound_library_download_failed',
          error: message,
        });
        throw err;
      } finally {
        this.activeJobPromise = null;
      }
    })();

    // Surface synchronous validation errors cleanly while letting network downloads run async
    void this.activeJobPromise.catch(() => {});
    return this.getStatus(enabledPolicy);
  }

  async deletePacks(enabledPolicy: boolean): Promise<SoundLibraryStatus> {
    if (this.activeJobPromise) {
      throw new DomainError(409, 'Cannot delete UI SFX packs while download is in progress');
    }
    this.lastError = null;
    this.progressPct = 0;
    fs.rmSync(this.soundDir, { recursive: true, force: true });
    return this.getStatus(enabledPolicy);
  }

  async readSoundAsset(
    pack: string,
    fileName: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    if (!VALID_PACK_SET.has(pack as UisfxPackId) || !VALID_FILENAME_RE.test(fileName)) {
      return null;
    }
    const targetPath = path.join(this.soundDir, 'sounds', pack, fileName);
    const resolvedRoot = path.resolve(this.soundDir, 'sounds', pack);
    const resolvedFile = path.resolve(targetPath);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
      return null;
    }
    try {
      const buffer = await fs.promises.readFile(resolvedFile);
      const contentType = fileName.endsWith('.ogg') ? 'audio/ogg' : 'audio/mpeg';
      return { buffer, contentType };
    } catch {
      return null;
    }
  }
}
