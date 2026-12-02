import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SOUND_PREFERENCES } from '@loved-ones/shared';
import { showSystemNotification } from '../lib/notifications';
import {
  decodeAndValidateAudioFile,
  readStoredSoundPreferences,
  writeStoredSoundPreferences,
} from '../lib/soundStorage';

describe('sound preferences & upload validation (#56)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists per-user preferences cleanly and migrates legacy mute flag', () => {
    const storageMap = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
      },
    });

    expect(readStoredSoundPreferences('user-1')).toEqual(DEFAULT_SOUND_PREFERENCES);

    storageMap.set('lovedones_chat_alerts_v1', 'off');
    expect(readStoredSoundPreferences('user-2').muted).toBe(true);

    writeStoredSoundPreferences('user-1', {
      ...DEFAULT_SOUND_PREFERENCES,
      volume: 0.4,
      pack: 'glass',
      tiers: { alerts: true, actions: false, micro: true },
    });
    expect(readStoredSoundPreferences('user-1')).toMatchObject({
      volume: 0.4,
      pack: 'glass',
      tiers: { alerts: true, actions: false, micro: true },
    });
    expect(storageMap.get('lovedones_chat_alerts_v1')).toBe('on');
  });

  it('enforces size, format, and decoded duration constraints on custom audio uploads', async () => {
    const fakeMp3File = (size: number, name = 'alert.mp3', type = 'audio/mpeg'): File =>
      ({
        name,
        type,
        size,
        arrayBuffer: async () => new ArrayBuffer(Math.min(size, 64)),
      }) as unknown as File;

    await expect(
      decodeAndValidateAudioFile(fakeMp3File(600 * 1024), async () => 1.5),
    ).rejects.toThrow(/512 KB/i);

    await expect(
      decodeAndValidateAudioFile(fakeMp3File(1024, 'bad.txt', 'text/plain'), async () => 1.5),
    ).rejects.toThrow(/Unsupported audio format/i);

    await expect(
      decodeAndValidateAudioFile(fakeMp3File(1024), async () => 7.2),
    ).rejects.toThrow(/5 seconds or shorter/i);

    const ok = await decodeAndValidateAudioFile(fakeMp3File(2048), async () => 1.8);
    expect(ok.fileName).toBe('alert.mp3');
    expect(ok.durationSeconds).toBe(1.8);
    expect(ok.sizeBytes).toBe(2048);
  });

  it('routes foreground alerts through ServiceWorkerRegistration.showNotification before falling back', async () => {
    const swShowNotification = vi.fn().mockResolvedValue(undefined);
    const ctorMock = vi.fn();
    const NotificationMock = Object.assign(ctorMock, { permission: 'granted' });
    vi.stubGlobal('Notification', NotificationMock);
    vi.stubGlobal('navigator', {
      serviceWorker: {
        ready: Promise.resolve({
          showNotification: swShowNotification,
        }),
      },
    });
    vi.stubGlobal('window', {
      Notification: NotificationMock,
      setTimeout,
      focus: vi.fn(),
    });

    const deliveredViaSw = await showSystemNotification({
      title: 'Alice · Family',
      body: 'Arrived at Home',
      tag: 'lovedones-place-1',
      silent: true,
    });
    expect(deliveredViaSw).toBe(true);
    expect(swShowNotification).toHaveBeenCalledWith(
      'Alice · Family',
      expect.objectContaining({
        body: 'Arrived at Home',
        silent: true,
      }),
    );
    expect(ctorMock).not.toHaveBeenCalled();

    // When no Service Worker exists, fall back cleanly to window Notification constructor
    vi.stubGlobal('navigator', {});
    const deliveredFallback = await showSystemNotification({
      title: 'Notification alerts enabled',
      silent: false,
    });
    expect(deliveredFallback).toBe(true);
    expect(ctorMock).toHaveBeenCalledWith(
      'Notification alerts enabled',
      expect.objectContaining({ silent: false }),
    );
  });
});
