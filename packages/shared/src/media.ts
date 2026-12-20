import { MediaAttachmentKind } from './schemas.js';

export const DEFAULT_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const DEFAULT_MAX_VIDEO_SNIPPET_BYTES = 35 * 1024 * 1024;
export const MAX_VIDEO_SNIPPET_DURATION_MS = 60_000;

export interface ValidatedMediaFile {
  kind: MediaAttachmentKind;
  mimeType: string;
  extension: string;
  sanitizedFilename: string;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  md: 'text/markdown',
  zip: 'application/zip',
};

const BLOCKED_EXTENSIONS = new Set([
  'svg',
  'svgz',
  'html',
  'htm',
  'js',
  'mjs',
  'cjs',
  'exe',
  'dll',
  'bat',
  'cmd',
  'sh',
  'bash',
  'ps1',
  'msi',
  'apk',
  'php',
]);

export function sanitizeOriginalFilename(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() ?? 'attachment';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 180) || 'attachment';
}

function startsWithAscii(bytes: Uint8Array, text: string, offset = 0): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function isProbablyPlainText(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]!;
    if (b === 0) return false;
  }
  return true;
}

/**
 * Validates uploaded media/attachments against extension blocklists, MIME policy,
 * and leading file magic bytes so executable/HTML/SVG payloads cannot masquerade
 * as safe attachments or video snippets.
 */
export function validateMediaUpload(params: {
  filename: string;
  declaredMime?: string | null;
  bytes: Uint8Array;
  maxBytes?: number;
  videoOnly?: boolean;
  /** Allow both safe images (JPEG/PNG/GIF/WebP) and videos (MP4/MOV/WebM) for Moments. */
  allowImageAndVideo?: boolean;
}): ValidatedMediaFile {
  const sanitizedFilename = sanitizeOriginalFilename(params.filename);
  const ext = sanitizedFilename.includes('.')
    ? sanitizedFilename.split('.').pop()!.toLowerCase()
    : '';
  const declared = (params.declaredMime ?? '')
    .toLowerCase()
    .split(';')[0]!
    .trim();
  const limit = params.maxBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;

  if (params.bytes.byteLength === 0) {
    throw new Error('Uploaded file cannot be empty');
  }
  if (params.bytes.byteLength > limit) {
    throw new Error(`File exceeds maximum allowed size (${Math.round(limit / (1024 * 1024))} MB)`);
  }
  if (BLOCKED_EXTENSIONS.has(ext) || declared === 'image/svg+xml' || declared === 'text/html') {
    throw new Error('Blocked potentially unsafe file type');
  }

  const b = params.bytes;

  // Images
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    if (params.videoOnly) throw new Error('Expected a video file (MP4, MOV, or WebM)');
    return { kind: 'image', mimeType: 'image/jpeg', extension: 'jpg', sanitizedFilename };
  }
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    if (params.videoOnly) throw new Error('Expected a video file (MP4, MOV, or WebM)');
    return { kind: 'image', mimeType: 'image/png', extension: 'png', sanitizedFilename };
  }
  if (startsWithAscii(b, 'GIF87a') || startsWithAscii(b, 'GIF89a')) {
    if (params.videoOnly) throw new Error('Expected a video file (MP4, MOV, or WebM)');
    return { kind: 'image', mimeType: 'image/gif', extension: 'gif', sanitizedFilename };
  }
  if (startsWithAscii(b, 'RIFF', 0) && startsWithAscii(b, 'WEBP', 8)) {
    if (params.videoOnly) throw new Error('Expected a video file (MP4, MOV, or WebM)');
    return { kind: 'image', mimeType: 'image/webp', extension: 'webp', sanitizedFilename };
  }

  // ISO BMFF containers: MP4 / QuickTime MOV / M4A
  if (b.length >= 12 && startsWithAscii(b, 'ftyp', 4)) {
    const majorBrand = String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!).toLowerCase();
    const isAudioM4a =
      majorBrand.startsWith('m4a') ||
      declared === 'audio/mp4' ||
      declared === 'audio/x-m4a' ||
      ext === 'm4a';
    if (isAudioM4a && !params.videoOnly && !params.allowImageAndVideo) {
      return { kind: 'audio', mimeType: 'audio/mp4', extension: 'm4a', sanitizedFilename };
    }
    const isQuickTime = majorBrand === 'qt  ' || ext === 'mov' || declared === 'video/quicktime';
    return {
      kind: 'video',
      mimeType: isQuickTime ? 'video/quicktime' : 'video/mp4',
      extension: isQuickTime ? 'mov' : 'mp4',
      sanitizedFilename,
    };
  }

  // EBML containers: WebM / MKV (audio or video)
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const isAudio =
      !params.videoOnly &&
      !params.allowImageAndVideo &&
      (declared.startsWith('audio/webm') || ext === 'weba' || ext === 'oga');
    return {
      kind: isAudio ? 'audio' : 'video',
      mimeType: isAudio ? 'audio/webm' : 'video/webm',
      extension: 'webm',
      sanitizedFilename,
    };
  }

  // Audio formats: OGG, WAV, MP3, AAC
  if (startsWithAscii(b, 'OggS')) {
    if (params.videoOnly || params.allowImageAndVideo) {
      throw new Error(
        params.allowImageAndVideo
          ? 'Expected a photo or video file'
          : 'Expected a video file (MP4, MOV, or WebM)',
      );
    }
    return { kind: 'audio', mimeType: 'audio/ogg', extension: 'ogg', sanitizedFilename };
  }
  if (startsWithAscii(b, 'RIFF', 0) && startsWithAscii(b, 'WAVE', 8)) {
    if (params.videoOnly || params.allowImageAndVideo) {
      throw new Error(
        params.allowImageAndVideo
          ? 'Expected a photo or video file'
          : 'Expected a video file (MP4, MOV, or WebM)',
      );
    }
    return { kind: 'audio', mimeType: 'audio/wav', extension: 'wav', sanitizedFilename };
  }
  if (
    startsWithAscii(b, 'ID3') ||
    (b.length >= 2 && b[0] === 0xff && ((b[1]! & 0xe0) === 0xe0))
  ) {
    if (params.videoOnly || params.allowImageAndVideo) {
      throw new Error(
        params.allowImageAndVideo
          ? 'Expected a photo or video file'
          : 'Expected a video file (MP4, MOV, or WebM)',
      );
    }
    const isAac = ext === 'aac' || declared === 'audio/aac';
    return {
      kind: 'audio',
      mimeType: isAac ? 'audio/aac' : 'audio/mpeg',
      extension: isAac ? 'aac' : 'mp3',
      sanitizedFilename,
    };
  }

  if (params.videoOnly) {
    throw new Error('Unsupported video format. Upload MP4, MOV, or WebM.');
  }
  if (params.allowImageAndVideo) {
    throw new Error('Unsupported moment format. Upload a photo (JPEG/PNG/WebP/GIF) or video (MP4/MOV/WebM).');
  }

  // Generic safe document / archive types
  if (startsWithAscii(b, '%PDF-')) {
    return { kind: 'file', mimeType: 'application/pdf', extension: 'pdf', sanitizedFilename };
  }
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) {
    return {
      kind: 'file',
      mimeType: MIME_BY_EXTENSION[ext] ?? 'application/zip',
      extension: ext || 'zip',
      sanitizedFilename,
    };
  }
  if (
    (ext === 'txt' || ext === 'csv' || ext === 'json' || ext === 'md' || declared.startsWith('text/')) &&
    isProbablyPlainText(b)
  ) {
    return {
      kind: 'file',
      mimeType: MIME_BY_EXTENSION[ext] ?? 'text/plain',
      extension: ext || 'txt',
      sanitizedFilename,
    };
  }

  throw new Error('Unsupported file format or mismatched file header');
}

/**
 * Strips EXIF/GPS/XMP/IPTC metadata segments from JPEG and ancillary metadata chunks
 * from PNG so photos uploaded by FUZZED members do not leak embedded GPS coordinates.
 */
export function stripImageExifMetadata(bytes: Uint8Array, mimeType: string): Uint8Array {
  if (mimeType === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return bytes;
    }
    const kept: Uint8Array[] = [bytes.subarray(0, 2)];
    let pos = 2;
    while (pos < bytes.length - 1) {
      if (bytes[pos] !== 0xff) break;
      let marker = bytes[pos + 1]!;
      while (marker === 0xff && pos + 2 < bytes.length) {
        pos += 1;
        marker = bytes[pos + 1]!;
      }
      // EOI or SOS (Start Of Scan -> copy remainder verbatim)
      if (marker === 0xd9) {
        kept.push(bytes.subarray(pos, pos + 2));
        pos += 2;
        break;
      }
      if (marker === 0xda) {
        kept.push(bytes.subarray(pos));
        pos = bytes.length;
        break;
      }
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        kept.push(bytes.subarray(pos, pos + 2));
        pos += 2;
        continue;
      }
      if (pos + 4 > bytes.length) {
        kept.push(bytes.subarray(pos));
        break;
      }
      const segLen = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
      if (segLen < 2 || pos + 2 + segLen > bytes.length) {
        kept.push(bytes.subarray(pos));
        break;
      }
      // Drop APP1..APP15 (0xe1..0xef, which hold EXIF/GPS/XMP/IPTC) and COM (0xfe)
      const isMetadataMarker = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (!isMetadataMarker) {
        kept.push(bytes.subarray(pos, pos + 2 + segLen));
      }
      pos += 2 + segLen;
    }
    const total = kept.reduce((acc, part) => acc + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of kept) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  if (mimeType === 'image/png') {
    if (
      bytes.length < 8 ||
      bytes[0] !== 0x89 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e ||
      bytes[3] !== 0x47
    ) {
      return bytes;
    }
    const strippedChunkTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'pHYs']);
    const kept: Uint8Array[] = [bytes.subarray(0, 8)];
    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const length =
        ((bytes[pos]! << 24) |
          (bytes[pos + 1]! << 16) |
          (bytes[pos + 2]! << 8) |
          bytes[pos + 3]!) >>>
        0;
      const chunkTotal = 12 + length;
      if (pos + chunkTotal > bytes.length) {
        kept.push(bytes.subarray(pos));
        break;
      }
      const type = String.fromCharCode(
        bytes[pos + 4]!,
        bytes[pos + 5]!,
        bytes[pos + 6]!,
        bytes[pos + 7]!,
      );
      if (!strippedChunkTypes.has(type)) {
        kept.push(bytes.subarray(pos, pos + chunkTotal));
      }
      pos += chunkTotal;
      if (type === 'IEND') break;
    }
    const total = kept.reduce((acc, part) => acc + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of kept) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  return bytes;
}

export interface ParsedByteRange {
  status: 'ok' | 'unsatisfiable';
  start: number;
  end: number;
}

export function parseHttpByteRange(
  rangeHeader: string | undefined,
  totalSize: number,
): ParsedByteRange | null {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) {
    return null;
  }
  if (totalSize <= 0) {
    return { status: 'unsatisfiable', start: 0, end: 0 };
  }
  const spec = rangeHeader.slice('bytes='.length).split(',')[0]?.trim() ?? '';
  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) {
    return { status: 'unsatisfiable', start: 0, end: 0 };
  }
  const rawStart = spec.slice(0, dashIdx).trim();
  const rawEnd = spec.slice(dashIdx + 1).trim();

  if (rawStart === '') {
    const suffixLen = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return { status: 'unsatisfiable', start: 0, end: 0 };
    }
    const start = Math.max(0, totalSize - suffixLen);
    return { status: 'ok', start, end: totalSize - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  const end = rawEnd === '' ? totalSize - 1 : Math.min(totalSize - 1, Number.parseInt(rawEnd, 10));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return { status: 'unsatisfiable', start: 0, end: 0 };
  }
  return { status: 'ok', start, end };
}

export interface CachedVideoShareGroupsPreference {
  mode: 'all' | 'custom';
  groupIds: string[];
}

/**
 * Restores a user's last video-sharing group choice, filtering out departed groups cleanly.
 */
export function resolveCachedVideoShareGroups(
  cached: CachedVideoShareGroupsPreference | null | undefined,
  availableGroupIds: readonly string[],
  fallbackGroupId?: string | null,
): CachedVideoShareGroupsPreference {
  const availableSet = new Set(availableGroupIds);
  if (cached?.mode === 'all' && availableGroupIds.length > 0) {
    return { mode: 'all', groupIds: [...availableGroupIds] };
  }
  if (cached?.mode === 'custom') {
    const valid = cached.groupIds.filter((id) => availableSet.has(id));
    if (valid.length > 0) {
      const allSelected = valid.length === availableGroupIds.length && availableGroupIds.length > 0;
      return { mode: allSelected ? 'all' : 'custom', groupIds: valid };
    }
  }
  if (fallbackGroupId && availableSet.has(fallbackGroupId)) {
    return {
      mode: availableGroupIds.length === 1 ? 'all' : 'custom',
      groupIds: [fallbackGroupId],
    };
  }
  if (availableGroupIds.length > 0) {
    return { mode: 'all', groupIds: [...availableGroupIds] };
  }
  return { mode: 'custom', groupIds: [] };
}
