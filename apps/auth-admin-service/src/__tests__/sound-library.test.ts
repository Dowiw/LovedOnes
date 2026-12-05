import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractUisfxTarballBuffer,
  SoundLibraryModule,
} from '../domain/sound-library-module.js';

function makeTarHeader(fileName: string, size: number, typeChar = '0'): Buffer {
  const header = Buffer.alloc(512, 0);
  Buffer.from(fileName, 'utf8').copy(header, 0);
  Buffer.from('0000644\0', 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(size.toString(8).padStart(11, '0') + '\0', 'ascii').copy(header, 124);
  Buffer.from('00000000000\0', 'ascii').copy(header, 136);
  header.fill(0x20, 148, 156);
  header[156] = typeChar.charCodeAt(0);
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i]!;
  }
  Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(header, 148);
  return header;
}

function buildTestTgz(files: Array<{ name: string; content: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  for (const file of files) {
    chunks.push(makeTarHeader(file.name, file.content.length));
    chunks.push(file.content);
    const pad = (512 - (file.content.length % 512)) % 512;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks));
}

describe('SoundLibraryModule (#56)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('extracts valid uisfx tarball entries safely and blocks path traversal', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovedones-sfx-tar-'));
    tempDirs.push(tmpDir);

    const tgz = buildTestTgz([
      {
        name: 'package/manifest.json',
        content: Buffer.from(JSON.stringify({ version: '0.4.0' }), 'utf8'),
      },
      {
        name: 'package/sounds/soft/receive.mp3',
        content: Buffer.from('FAKE_MP3_SOFT', 'utf8'),
      },
      {
        name: 'package/sounds/minimal/success.ogg',
        content: Buffer.from('FAKE_OGG_MINIMAL', 'utf8'),
      },
      {
        name: 'package/sounds/../../evil.mp3',
        content: Buffer.from('EVIL', 'utf8'),
      },
    ]);

    const meta = extractUisfxTarballBuffer(tgz, tmpDir);
    expect(meta.version).toBe('0.4.0');
    expect(meta.packs).toEqual(['minimal', 'soft']);
    expect(meta.fileCount).toBe(2);
    expect(fs.existsSync(path.join(tmpDir, 'sounds', 'soft', 'receive.mp3'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'sounds', 'minimal', 'success.ogg'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'evil.mp3'))).toBe(false);
  });

  it('tracks download -> ready -> delete lifecycle and reads assets safely', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovedones-sfx-mod-'));
    tempDirs.push(tmpDir);
    const logs: Array<{ level: string; msg: string }> = [];

    let resolveDownload!: () => void;
    const mod = new SoundLibraryModule({
      soundDir: tmpDir,
      downloader: {
        async downloadAndExtract(destDir, onProgress) {
          onProgress(35);
          await new Promise<void>((resolve) => {
            resolveDownload = resolve;
          });
          fs.mkdirSync(path.join(destDir, 'sounds', 'soft'), { recursive: true });
          fs.writeFileSync(path.join(destDir, 'sounds', 'soft', 'notification.mp3'), 'MP3DATA');
          onProgress(100);
          return {
            version: '0.4.0',
            packs: ['soft'],
            totalBytes: 7,
            fileCount: 1,
            downloadedAt: '2026-12-02T14:00:00.000Z',
          };
        },
      },
      onLog: (level, msg) => logs.push({ level, msg }),
    });

    expect(mod.getStatus(false)).toMatchObject({
      status: 'not_downloaded',
      enabled: false,
      downloaded: false,
      fileCount: 0,
    });

    const downloadingStatus = await mod.startDownload(true);
    expect(downloadingStatus.status).toBe('downloading');

    resolveDownload();
    await new Promise((r) => setTimeout(r, 20));

    const readyStatus = mod.getStatus(true);
    expect(readyStatus).toMatchObject({
      status: 'ready',
      enabled: true,
      downloaded: true,
      packs: ['soft'],
      fileCount: 1,
      progressPct: 100,
    });

    const asset = await mod.readSoundAsset('soft', 'notification.mp3');
    expect(asset?.contentType).toBe('audio/mpeg');
    expect(asset?.buffer.toString('utf8')).toBe('MP3DATA');

    expect(await mod.readSoundAsset('../etc', 'passwd')).toBeNull();
    expect(await mod.readSoundAsset('soft', '../evil.mp3')).toBeNull();

    const cleared = await mod.deletePacks(false);
    expect(cleared).toMatchObject({
      status: 'not_downloaded',
      downloaded: false,
      packs: [],
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });
});
