import { describe, expect, it } from 'vitest';
import {
  alignMomentsToTimelapse,
  buildTimelapseTimeline,
  CreateLocationVideoSnippetSchema,
  parseHttpByteRange,
  resolveCachedVideoShareGroups,
  SendMessageSchema,
  stripImageExifMetadata,
  validateMediaUpload,
  type LocationVideoSnippet,
} from '../index.js';

describe('@loved-ones/shared media & timelapse moments', () => {
  it('validates media uploads by magic bytes and blocks unsafe types', () => {
    const jpeg = validateMediaUpload({
      filename: '../folder/photo.jpg',
      declaredMime: 'image/jpeg',
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    });
    expect(jpeg.kind).toBe('image');
    expect(jpeg.mimeType).toBe('image/jpeg');
    expect(jpeg.sanitizedFilename).toBe('photo.jpg');

    const mp4Bytes = new Uint8Array(16);
    mp4Bytes.set([0x00, 0x00, 0x00, 0x18], 0);
    mp4Bytes.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
    mp4Bytes.set([0x69, 0x73, 0x6f, 0x6d], 8); // isom
    const video = validateMediaUpload({
      filename: 'clip.mp4',
      declaredMime: 'video/mp4',
      bytes: mp4Bytes,
      videoOnly: true,
    });
    expect(video.kind).toBe('video');
    expect(video.mimeType).toBe('video/mp4');

    expect(() =>
      validateMediaUpload({
        filename: 'payload.svg',
        declaredMime: 'image/svg+xml',
        bytes: new TextEncoder().encode('<svg onload="alert(1)"/>'),
      }),
    ).toThrow(/unsafe/i);

    expect(() =>
      validateMediaUpload({
        filename: 'fake.mp4',
        declaredMime: 'video/mp4',
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        videoOnly: true,
      }),
    ).toThrow(/video/i);

    const photoMoment = validateMediaUpload({
      filename: 'story.jpg',
      declaredMime: 'image/jpeg',
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      allowImageAndVideo: true,
    });
    expect(photoMoment.kind).toBe('image');
    expect(photoMoment.mimeType).toBe('image/jpeg');

    expect(() =>
      validateMediaUpload({
        filename: 'doc.pdf',
        declaredMime: 'application/pdf',
        bytes: new TextEncoder().encode('%PDF-1.7'),
        allowImageAndVideo: true,
      }),
    ).toThrow(/moment/i);

    expect(() =>
      validateMediaUpload({
        filename: 'note.txt',
        declaredMime: 'text/plain',
        bytes: new Uint8Array([1, 2, 3, 4]),
        maxBytes: 2,
      }),
    ).toThrow(/exceeds/i);
  });

  it('strips EXIF/APP metadata segments from JPEG and ancillary chunks from PNG', () => {
    // SOI + APP1 (EXIF, len=6) + SOS (scan data)
    const jpegWithExif = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66,
      0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9,
    ]);
    const strippedJpeg = stripImageExifMetadata(jpegWithExif, 'image/jpeg');
    expect(Array.from(strippedJpeg)).toEqual([
      0xff, 0xd8,
      0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9,
    ]);

    // PNG signature + IHDR (len 1) + eXIf (len 2) + IEND (len 0)
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ihdr = [0, 0, 0, 1, 0x49, 0x48, 0x44, 0x52, 0xaa, 0, 0, 0, 0];
    const exif = [0, 0, 0, 2, 0x65, 0x58, 0x49, 0x66, 0xbb, 0xcc, 0, 0, 0, 0];
    const iend = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0];
    const strippedPng = stripImageExifMetadata(
      new Uint8Array([...pngSig, ...ihdr, ...exif, ...iend]),
      'image/png',
    );
    expect(Array.from(strippedPng)).toEqual([...pngSig, ...ihdr, ...iend]);
  });

  it('parses HTTP byte Range headers accurately', () => {
    expect(parseHttpByteRange(undefined, 1000)).toBeNull();
    expect(parseHttpByteRange('bytes=0-99', 1000)).toEqual({ status: 'ok', start: 0, end: 99 });
    expect(parseHttpByteRange('bytes=900-', 1000)).toEqual({ status: 'ok', start: 900, end: 999 });
    expect(parseHttpByteRange('bytes=-100', 1000)).toEqual({ status: 'ok', start: 900, end: 999 });
    expect(parseHttpByteRange('bytes=1000-1200', 1000)?.status).toBe('unsatisfiable');
    expect(parseHttpByteRange('bytes=50-10', 1000)?.status).toBe('unsatisfiable');
  });

  it('resolves cached video share groups across all/custom and departed groups', () => {
    expect(
      resolveCachedVideoShareGroups({ mode: 'all', groupIds: ['g1'] }, ['g1', 'g2', 'g3']),
    ).toEqual({ mode: 'all', groupIds: ['g1', 'g2', 'g3'] });

    expect(
      resolveCachedVideoShareGroups(
        { mode: 'custom', groupIds: ['g2', 'departed'] },
        ['g1', 'g2', 'g3'],
      ),
    ).toEqual({ mode: 'custom', groupIds: ['g2'] });

    expect(
      resolveCachedVideoShareGroups({ mode: 'custom', groupIds: ['departed'] }, ['g1', 'g2'], 'g2'),
    ).toEqual({ mode: 'custom', groupIds: ['g2'] });
  });

  it('validates chat attachment messages and location video snippets via Zod', () => {
    const gid = '11111111-1111-4111-8111-111111111111';
    const aid = '22222222-2222-4222-8222-222222222222';
    expect(SendMessageSchema.safeParse({ groupId: gid, content: '' }).success).toBe(false);
    expect(
      SendMessageSchema.safeParse({ groupId: gid, content: '', attachmentIds: [aid] }).success,
    ).toBe(true);
    expect(
      CreateLocationVideoSnippetSchema.safeParse({
        latitude: 52.52,
        longitude: 13.4,
        durationMs: 12000,
        groupIds: [gid],
      }).success,
    ).toBe(true);
  });

  it('aligns video moments onto Timelapse timeline and respects FUZZED context labels', () => {
    const timeline = buildTimelapseTimeline({
      trails: [
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.52,
          longitude: 13.4,
          recordedAt: '2026-12-01T10:00:00.000Z',
          isFuzzed: false,
        },
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.53,
          longitude: 13.41,
          recordedAt: '2026-12-01T10:10:00.000Z',
          isFuzzed: false,
        },
      ],
    });

    const snippets: LocationVideoSnippet[] = [
      {
        id: '33333333-3333-4333-8333-333333333333',
        userId: 'u1',
        username: 'Alice',
        latitude: 52.525,
        longitude: 13.405,
        isFuzzed: false,
        placeId: null,
        placeName: 'Park',
        locationLabel: null,
        caption: 'Sunny walk',
        mimeType: 'video/mp4',
        byteSize: 1024,
        durationMs: 8000,
        recordedAt: '2026-12-01T10:05:00.000Z',
        createdAt: '2026-12-01T10:05:01.000Z',
        groupIds: ['11111111-1111-4111-8111-111111111111'],
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        userId: 'u2',
        username: 'Bob',
        latitude: 52.52,
        longitude: 13.4,
        isFuzzed: true,
        placeId: null,
        placeName: null,
        locationLabel: '~1 km zone',
        caption: null,
        mimeType: 'video/webm',
        byteSize: 2048,
        durationMs: 5000,
        recordedAt: '2026-12-01T10:08:00.000Z',
        createdAt: '2026-12-01T10:08:01.000Z',
        groupIds: ['11111111-1111-4111-8111-111111111111'],
      },
    ];

    const aligned = alignMomentsToTimelapse(
      timeline,
      snippets,
      Date.parse('2026-12-01T10:05:15.000Z'),
    );
    expect(aligned).toHaveLength(2);
    expect(aligned[0]!.contextLabel).toBe('At Park');
    expect(aligned[0]!.isActive).toBe(true);
    expect(aligned[0]!.percent).toBeCloseTo(50, 0);
    expect(aligned[1]!.contextLabel).toBe('~1 km zone');
    expect(aligned[1]!.isActive).toBe(false);
  });
});
