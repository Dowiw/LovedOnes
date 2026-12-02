'use client';

import {
  createCueCooldownTracker,
  isPackLibraryAvailable,
  resolveSoundSlotEffectiveSource,
  SOUND_EVENT_CUES,
  SOUND_SLOTS,
  SoundEventId,
  SoundLibraryStatus,
  SoundPreferences,
  SoundSlotId,
  SoundSlotSource,
  UisfxPackId,
} from '@loved-ones/shared';
import { getSoundAssetUrl } from './api';
import { StoredCustomSoundClip } from './soundStorage';

interface SynthNote {
  offsetSec: number;
  freq: number;
  durationSec: number;
  type?: OscillatorType;
  gain?: number;
}

const BUILTIN_SLOT_SYNTH: Record<SoundSlotId, SynthNote[]> = {
  chat: [
    { offsetSec: 0, freq: 587.33, durationSec: 0.11, type: 'sine', gain: 0.14 },
    { offsetSec: 0.085, freq: 880, durationSec: 0.14, type: 'sine', gain: 0.13 },
  ],
  checkin: [
    { offsetSec: 0, freq: 523.25, durationSec: 0.12, type: 'triangle', gain: 0.14 },
    { offsetSec: 0.095, freq: 659.25, durationSec: 0.12, type: 'triangle', gain: 0.14 },
    { offsetSec: 0.19, freq: 783.99, durationSec: 0.18, type: 'sine', gain: 0.12 },
  ],
  places: [
    { offsetSec: 0, freq: 440, durationSec: 0.14, type: 'sine', gain: 0.13 },
    { offsetSec: 0.11, freq: 659.25, durationSec: 0.19, type: 'sine', gain: 0.12 },
  ],
  system: [
    { offsetSec: 0, freq: 659.25, durationSec: 0.1, type: 'sine', gain: 0.11 },
    { offsetSec: 0.08, freq: 987.77, durationSec: 0.15, type: 'sine', gain: 0.11 },
  ],
};

function getSynthNotesForEvent(eventId: SoundEventId): SynthNote[] {
  const def = SOUND_EVENT_CUES[eventId];
  if (def.slot) {
    return BUILTIN_SLOT_SYNTH[def.slot];
  }
  switch (eventId) {
    case 'chat_send':
      return [{ offsetSec: 0, freq: 740, durationSec: 0.075, type: 'sine', gain: 0.08 }];
    case 'place_saved':
      return BUILTIN_SLOT_SYNTH.places;
    case 'action_error':
      return [
        { offsetSec: 0, freq: 330, durationSec: 0.11, type: 'triangle', gain: 0.11 },
        { offsetSec: 0.09, freq: 247, durationSec: 0.15, type: 'triangle', gain: 0.1 },
      ];
    case 'action_delete':
      return [
        { offsetSec: 0, freq: 420, durationSec: 0.07, type: 'sine', gain: 0.09 },
        { offsetSec: 0.06, freq: 290, durationSec: 0.11, type: 'sine', gain: 0.08 },
      ];
    case 'media_play':
      return [{ offsetSec: 0, freq: 620, durationSec: 0.08, type: 'sine', gain: 0.09 }];
    case 'media_pause':
      return [{ offsetSec: 0, freq: 480, durationSec: 0.08, type: 'sine', gain: 0.08 }];
    case 'media_seek':
      return [{ offsetSec: 0, freq: 700, durationSec: 0.035, type: 'sine', gain: 0.045 }];
    case 'socket_connect':
      return [
        { offsetSec: 0, freq: 523.25, durationSec: 0.07, type: 'sine', gain: 0.07 },
        { offsetSec: 0.06, freq: 783.99, durationSec: 0.1, type: 'sine', gain: 0.07 },
      ];
    case 'socket_disconnect':
      return [
        { offsetSec: 0, freq: 493.88, durationSec: 0.08, type: 'sine', gain: 0.07 },
        { offsetSec: 0.07, freq: 369.99, durationSec: 0.12, type: 'sine', gain: 0.07 },
      ];
    case 'ui_toggle_on':
      return [{ offsetSec: 0, freq: 680, durationSec: 0.055, type: 'sine', gain: 0.06 }];
    case 'ui_toggle_off':
      return [{ offsetSec: 0, freq: 480, durationSec: 0.055, type: 'sine', gain: 0.06 }];
    case 'ui_open':
      return [{ offsetSec: 0, freq: 560, durationSec: 0.06, type: 'sine', gain: 0.055 }];
    case 'ui_close':
      return [{ offsetSec: 0, freq: 420, durationSec: 0.06, type: 'sine', gain: 0.05 }];
    case 'map_snap':
    case 'ui_select':
    default:
      return [{ offsetSec: 0, freq: 600, durationSec: 0.05, type: 'sine', gain: 0.055 }];
  }
}

export class LovedOnesAudioEngine {
  private ctx: AudioContext | null = null;
  private packBufferCache = new Map<string, AudioBuffer>();
  private packInflight = new Map<string, Promise<AudioBuffer | null>>();
  private customBufferCache = new Map<string, AudioBuffer>();
  private cooldowns = createCueCooldownTracker();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  async unlock(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    try {
      await ctx.resume();
      return (ctx.state as AudioContextState) === 'running';
    } catch {
      return false;
    }
  }

  async decodeAudioDuration(arrayBuffer: ArrayBuffer): Promise<number> {
    const ctx = this.ensureContext();
    if (!ctx) {
      throw new Error('Web Audio API is unavailable in this browser.');
    }
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return decoded.duration;
  }

  invalidateCustomClip(slot: SoundSlotId): void {
    for (const key of [...this.customBufferCache.keys()]) {
      if (key.startsWith(`${slot}:`)) {
        this.customBufferCache.delete(key);
      }
    }
  }

  private playBuffer(buffer: AudioBuffer, gainValue: number): boolean {
    const ctx = this.ensureContext();
    if (!ctx || gainValue <= 0) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    gain.gain.setValueAtTime(Math.max(0.0001, Math.min(1, gainValue)), ctx.currentTime);
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(ctx.currentTime);
    return true;
  }

  private playSynth(notes: SynthNote[], volume: number, gainScale = 1): boolean {
    const ctx = this.ensureContext();
    if (!ctx || volume <= 0) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const baseTime = ctx.currentTime;
    for (const note of notes) {
      const startAt = baseTime + note.offsetSec;
      const peakGain = Math.max(0.001, Math.min(0.65, (note.gain ?? 0.12) * volume * gainScale));
      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0.0001, startAt);
      gainNode.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, startAt + note.durationSec);
      gainNode.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = note.type ?? 'sine';
      osc.frequency.setValueAtTime(note.freq, startAt);
      osc.connect(gainNode);
      osc.start(startAt);
      osc.stop(startAt + note.durationSec + 0.02);
    }
    return true;
  }

  private async loadCustomBuffer(clip: StoredCustomSoundClip): Promise<AudioBuffer | null> {
    const cacheKey = `${clip.slot}:${clip.updatedAt}`;
    const cached = this.customBufferCache.get(cacheKey);
    if (cached) return cached;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const decoded = await ctx.decodeAudioData(clip.arrayBuffer.slice(0));
      this.customBufferCache.set(cacheKey, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private async loadPackCueBuffer(
    pack: UisfxPackId,
    cue: string,
    accessToken: string | null,
  ): Promise<AudioBuffer | null> {
    const key = `${pack}/${cue}`;
    const cached = this.packBufferCache.get(key);
    if (cached) return cached;
    const existing = this.packInflight.get(key);
    if (existing) return existing;

    const promise = (async (): Promise<AudioBuffer | null> => {
      const ctx = this.ensureContext();
      if (!ctx || !accessToken) return null;
      for (const ext of ['mp3', 'ogg'] as const) {
        try {
          const url = getSoundAssetUrl(pack, `${cue}.${ext}`);
          const res = await fetch(url, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf);
          this.packBufferCache.set(key, decoded);
          return decoded;
        } catch {
          // try next format or fallback
        }
      }
      return null;
    })();

    this.packInflight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.packInflight.delete(key);
    }
  }

  async playEvent(params: {
    eventId: SoundEventId;
    preferences: SoundPreferences;
    soundLibrary: SoundLibraryStatus | null | undefined;
    accessToken: string | null;
    customClips: Partial<Record<SoundSlotId, StoredCustomSoundClip>>;
  }): Promise<boolean> {
    const { eventId, preferences, soundLibrary, accessToken, customClips } = params;
    if (preferences.muted || preferences.volume <= 0) {
      return false;
    }
    const cueDef = SOUND_EVENT_CUES[eventId];
    if (!preferences.tiers[cueDef.tier]) {
      return false;
    }
    if (!this.cooldowns.canPlay(eventId, cueDef.cooldownMs)) {
      return false;
    }

    const packAvailable = isPackLibraryAvailable(soundLibrary);

    if (cueDef.slot) {
      const clip = customClips[cueDef.slot];
      const source = resolveSoundSlotEffectiveSource(
        preferences.slots[cueDef.slot],
        packAvailable,
        Boolean(clip),
      );
      if (source === 'mute') {
        return false;
      }
      if (source === 'custom' && clip) {
        const buffer = await this.loadCustomBuffer(clip);
        if (buffer) {
          return this.playBuffer(buffer, preferences.volume * cueDef.gainScale);
        }
      }
      if (source === 'pack' && packAvailable) {
        const buffer = await this.loadPackCueBuffer(
          preferences.pack,
          cueDef.uisfxCue,
          accessToken,
        );
        if (buffer) {
          return this.playBuffer(buffer, preferences.volume * cueDef.gainScale);
        }
      }
      return this.playSynth(BUILTIN_SLOT_SYNTH[cueDef.slot], preferences.volume, cueDef.gainScale);
    }

    // Tier 2/3 interaction cues use active pack when any slot or pack library is enabled,
    // otherwise our gentle Web Audio tones
    if (packAvailable) {
      const buffer = await this.loadPackCueBuffer(preferences.pack, cueDef.uisfxCue, accessToken);
      if (buffer) {
        return this.playBuffer(buffer, preferences.volume * cueDef.gainScale);
      }
    }
    return this.playSynth(getSynthNotesForEvent(eventId), preferences.volume, cueDef.gainScale);
  }

  async previewSlot(params: {
    slot: SoundSlotId;
    sourceOverride?: SoundSlotSource;
    preferences: SoundPreferences;
    soundLibrary: SoundLibraryStatus | null | undefined;
    accessToken: string | null;
    customClips: Partial<Record<SoundSlotId, StoredCustomSoundClip>>;
  }): Promise<boolean> {
    const { slot, sourceOverride, preferences, soundLibrary, accessToken, customClips } = params;
    await this.unlock();
    const volume = preferences.volume > 0 ? preferences.volume : 0.7;
    const packAvailable = isPackLibraryAvailable(soundLibrary);
    const clip = customClips[slot];
    const effective = resolveSoundSlotEffectiveSource(
      sourceOverride ?? preferences.slots[slot],
      packAvailable,
      Boolean(clip),
    );
    if (effective === 'mute') {
      return false;
    }
    if (effective === 'custom' && clip) {
      const buffer = await this.loadCustomBuffer(clip);
      if (buffer) {
        return this.playBuffer(buffer, volume);
      }
    }
    if (effective === 'pack' && packAvailable) {
      const slotMeta = SOUND_SLOTS.find((s) => s.id === slot);
      const cue = slotMeta?.defaultPackCue ?? 'notification';
      const buffer = await this.loadPackCueBuffer(preferences.pack, cue, accessToken);
      if (buffer) {
        return this.playBuffer(buffer, volume);
      }
    }
    return this.playSynth(BUILTIN_SLOT_SYNTH[slot], volume, 1);
  }

  async previewPack(params: {
    pack: UisfxPackId;
    preferences: SoundPreferences;
    soundLibrary: SoundLibraryStatus | null | undefined;
    accessToken: string | null;
  }): Promise<boolean> {
    await this.unlock();
    if (!isPackLibraryAvailable(params.soundLibrary)) {
      return false;
    }
    const volume = params.preferences.volume > 0 ? params.preferences.volume : 0.7;
    const buffer = await this.loadPackCueBuffer(params.pack, 'notification', params.accessToken);
    if (buffer) {
      return this.playBuffer(buffer, volume);
    }
    return false;
  }
}

export const sharedAudioEngine = new LovedOnesAudioEngine();
