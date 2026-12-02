import { z } from 'zod';

export const UISFX_ATTRIBUTION = {
  name: 'UI SFX',
  author: 'Yuki Capital',
  codeLicense: 'MIT',
  audioLicense: 'CC0-1.0',
  homepageUrl: 'https://uisfx.com',
  repoUrl: 'https://github.com/romainsimon/uisfx',
  npmTarballUrl: 'https://registry.npmjs.org/uisfx/-/uisfx-0.4.0.tgz',
  version: '0.4.0',
} as const;

export const UISFX_PACK_IDS = [
  'minimal',
  'soft',
  'glass',
  'arcade',
  'mechanical',
  'organic',
  'dreamy',
  'scifi',
  'rubber',
  'cinematic',
  'studio',
  'zen',
] as const;

export const UisfxPackIdSchema = z.enum(UISFX_PACK_IDS);
export type UisfxPackId = z.infer<typeof UisfxPackIdSchema>;

export interface UisfxPackDefinition {
  id: UisfxPackId;
  label: string;
  description: string;
  bestFor: string;
  swatch: string;
  suggested?: boolean;
}

export const UISFX_PACKS: readonly UisfxPackDefinition[] = [
  {
    id: 'minimal',
    label: 'Minimal',
    description: 'Dry, precise, almost invisible.',
    bestFor: 'System UI, calm productivity',
    swatch: '#e84d2a',
    suggested: true,
  },
  {
    id: 'soft',
    label: 'Soft',
    description: 'Rounded felt, warm and reassuring.',
    bestFor: 'Family check-ins, everyday alerts',
    swatch: '#d47b83',
    suggested: true,
  },
  {
    id: 'glass',
    label: 'Glass',
    description: 'Bright, crystalline, and crisp.',
    bestFor: 'Clear presence & map notifications',
    swatch: '#4c8ca5',
  },
  {
    id: 'arcade',
    label: 'Arcade',
    description: 'Chunky pixels and cheerful voltage.',
    bestFor: 'Playful feedback & chiptune cues',
    swatch: '#7257d9',
  },
  {
    id: 'mechanical',
    label: 'Mechanical',
    description: 'Switches, relays, and firm detents.',
    bestFor: 'Tactile controls & clear clicks',
    swatch: '#68736f',
  },
  {
    id: 'organic',
    label: 'Organic',
    description: 'Wood, water, breath, and small stones.',
    bestFor: 'Calm, natural alerts',
    swatch: '#718b4e',
  },
  {
    id: 'dreamy',
    label: 'Dreamy',
    description: 'Airy blooms, soft light, and gentle sparkle.',
    bestFor: 'Ambient wellness & evening mode',
    swatch: '#a36cad',
  },
  {
    id: 'scifi',
    label: 'Sci-fi',
    description: 'Clean holographic pings with digital shimmer.',
    bestFor: 'Spatial telemetry & live tracking',
    swatch: '#20a29d',
  },
  {
    id: 'rubber',
    label: 'Rubber',
    description: 'Tactile elastic taps with quick rebound.',
    bestFor: 'Light mobile taps & casual feedback',
    swatch: '#d99a24',
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    description: 'Deep impacts, polished tails, and quiet scale.',
    bestFor: 'Media playback & dramatic cues',
    swatch: '#52525b',
  },
  {
    id: 'studio',
    label: 'Studio',
    description: 'Balanced studio transients engineered for clarity.',
    bestFor: 'High-clarity desktop alerts',
    swatch: '#2563eb',
  },
  {
    id: 'zen',
    label: 'Zen',
    description: 'Meditative harmonics and sparse chimes.',
    bestFor: 'Low-fatigue background notifications',
    swatch: '#0d9488',
  },
] as const;

export const SOUND_SLOT_IDS = ['chat', 'checkin', 'places', 'system'] as const;
export const SoundSlotIdSchema = z.enum(SOUND_SLOT_IDS);
export type SoundSlotId = z.infer<typeof SoundSlotIdSchema>;

export const SoundSlotSourceSchema = z.enum(['builtin', 'pack', 'custom', 'mute']);
export type SoundSlotSource = z.infer<typeof SoundSlotSourceSchema>;

export interface SoundSlotMetadata {
  id: SoundSlotId;
  label: string;
  description: string;
  defaultPackCue: string;
}

export const SOUND_SLOTS: readonly SoundSlotMetadata[] = [
  {
    id: 'chat',
    label: 'Chat Messages',
    description: 'Incoming group messages and shared place chat pings.',
    defaultPackCue: 'receive',
  },
  {
    id: 'checkin',
    label: 'Check-in Requests & Responses',
    description: 'Check-in pings, requests, and location confirmations.',
    defaultPackCue: 'notification',
  },
  {
    id: 'places',
    label: 'Place Arrivals & Departures',
    description: 'Geofenced arrivals, departures, and map Place broadcasts.',
    defaultPackCue: 'info',
  },
  {
    id: 'system',
    label: 'App Feedback & System Status',
    description: 'Saved actions, invites, download completions, and status alerts.',
    defaultPackCue: 'success',
  },
] as const;

export const SOUND_TIER_IDS = ['alerts', 'actions', 'micro'] as const;
export const SoundTierIdSchema = z.enum(SOUND_TIER_IDS);
export type SoundTierId = z.infer<typeof SoundTierIdSchema>;

export const SoundPreferencesSchema = z.object({
  volume: z.number().min(0).max(1).default(0.7),
  muted: z.boolean().default(false),
  pack: UisfxPackIdSchema.default('soft'),
  tiers: z
    .object({
      alerts: z.boolean().default(true),
      actions: z.boolean().default(true),
      micro: z.boolean().default(false),
    })
    .default({ alerts: true, actions: true, micro: false }),
  slots: z
    .object({
      chat: SoundSlotSourceSchema.default('builtin'),
      checkin: SoundSlotSourceSchema.default('builtin'),
      places: SoundSlotSourceSchema.default('builtin'),
      system: SoundSlotSourceSchema.default('builtin'),
    })
    .default({
      chat: 'builtin',
      checkin: 'builtin',
      places: 'builtin',
      system: 'builtin',
    }),
});
export type SoundPreferences = z.infer<typeof SoundPreferencesSchema>;

export const DEFAULT_SOUND_PREFERENCES: SoundPreferences = {
  volume: 0.7,
  muted: false,
  pack: 'soft',
  tiers: {
    alerts: true,
    actions: true,
    micro: false,
  },
  slots: {
    chat: 'builtin',
    checkin: 'builtin',
    places: 'builtin',
    system: 'builtin',
  },
};

export const SoundLibraryDownloadStateSchema = z.enum([
  'not_downloaded',
  'downloading',
  'ready',
  'error',
]);
export type SoundLibraryDownloadState = z.infer<typeof SoundLibraryDownloadStateSchema>;

export const SoundLibraryStatusSchema = z.object({
  status: SoundLibraryDownloadStateSchema,
  enabled: z.boolean(),
  downloaded: z.boolean(),
  packs: z.array(z.string()),
  totalBytes: z.number().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  downloadedAt: z.string().nullable(),
  progressPct: z.number().min(0).max(100),
  error: z.string().nullable(),
  version: z.string().nullable(),
});
export type SoundLibraryStatus = z.infer<typeof SoundLibraryStatusSchema>;

export type SoundEventId =
  | 'chat_send'
  | 'chat_receive'
  | 'chat_system_place'
  | 'checkin_request'
  | 'checkin_response'
  | 'place_arrival'
  | 'place_departure'
  | 'invite_or_approval'
  | 'place_saved'
  | 'action_success'
  | 'action_error'
  | 'action_delete'
  | 'media_play'
  | 'media_pause'
  | 'media_seek'
  | 'progress_complete'
  | 'socket_connect'
  | 'socket_disconnect'
  | 'ui_select'
  | 'ui_toggle_on'
  | 'ui_toggle_off'
  | 'ui_open'
  | 'ui_close'
  | 'map_snap';

export interface SoundCueDefinition {
  tier: SoundTierId;
  uisfxCue: string;
  cooldownMs: number;
  slot?: SoundSlotId;
  gainScale: number;
}

export const SOUND_EVENT_CUES: Record<SoundEventId, SoundCueDefinition> = {
  chat_send: { tier: 'alerts', uisfxCue: 'send', cooldownMs: 120, gainScale: 0.65 },
  chat_receive: {
    tier: 'alerts',
    uisfxCue: 'receive',
    cooldownMs: 450,
    slot: 'chat',
    gainScale: 0.9,
  },
  chat_system_place: {
    tier: 'alerts',
    uisfxCue: 'info',
    cooldownMs: 600,
    slot: 'places',
    gainScale: 0.8,
  },
  checkin_request: {
    tier: 'alerts',
    uisfxCue: 'notification',
    cooldownMs: 700,
    slot: 'checkin',
    gainScale: 0.95,
  },
  checkin_response: {
    tier: 'alerts',
    uisfxCue: 'notification',
    cooldownMs: 700,
    slot: 'checkin',
    gainScale: 0.9,
  },
  place_arrival: {
    tier: 'alerts',
    uisfxCue: 'info',
    cooldownMs: 1200,
    slot: 'places',
    gainScale: 0.9,
  },
  place_departure: {
    tier: 'alerts',
    uisfxCue: 'info',
    cooldownMs: 1200,
    slot: 'places',
    gainScale: 0.85,
  },
  invite_or_approval: {
    tier: 'alerts',
    uisfxCue: 'success',
    cooldownMs: 450,
    slot: 'system',
    gainScale: 0.85,
  },
  place_saved: { tier: 'actions', uisfxCue: 'success', cooldownMs: 300, gainScale: 0.75 },
  action_success: {
    tier: 'actions',
    uisfxCue: 'success',
    cooldownMs: 300,
    slot: 'system',
    gainScale: 0.75,
  },
  action_error: { tier: 'actions', uisfxCue: 'error', cooldownMs: 500, gainScale: 0.85 },
  action_delete: { tier: 'actions', uisfxCue: 'delete', cooldownMs: 300, gainScale: 0.8 },
  media_play: { tier: 'actions', uisfxCue: 'play', cooldownMs: 250, gainScale: 0.75 },
  media_pause: { tier: 'actions', uisfxCue: 'pause', cooldownMs: 250, gainScale: 0.7 },
  media_seek: { tier: 'actions', uisfxCue: 'seek', cooldownMs: 110, gainScale: 0.35 },
  progress_complete: {
    tier: 'actions',
    uisfxCue: 'complete',
    cooldownMs: 800,
    slot: 'system',
    gainScale: 0.85,
  },
  socket_connect: { tier: 'actions', uisfxCue: 'connect', cooldownMs: 2500, gainScale: 0.55 },
  socket_disconnect: {
    tier: 'actions',
    uisfxCue: 'disconnect',
    cooldownMs: 2500,
    gainScale: 0.6,
  },
  ui_select: { tier: 'micro', uisfxCue: 'select', cooldownMs: 90, gainScale: 0.45 },
  ui_toggle_on: { tier: 'micro', uisfxCue: 'toggle-on', cooldownMs: 110, gainScale: 0.5 },
  ui_toggle_off: { tier: 'micro', uisfxCue: 'toggle-off', cooldownMs: 110, gainScale: 0.45 },
  ui_open: { tier: 'micro', uisfxCue: 'open', cooldownMs: 150, gainScale: 0.45 },
  ui_close: { tier: 'micro', uisfxCue: 'close', cooldownMs: 150, gainScale: 0.4 },
  map_snap: { tier: 'micro', uisfxCue: 'snap', cooldownMs: 180, gainScale: 0.45 },
};

export const SOUND_CUSTOM_MAX_BYTES = 512 * 1024;
export const SOUND_CUSTOM_MAX_DURATION_SECONDS = 5;

export const SOUND_ALLOWED_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'webm']);
export const SOUND_ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'application/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/webm',
]);

export function validateCustomSoundUpload(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number;
}): { ok: true } | { ok: false; reason: string } {
  const ext = params.fileName.split('.').pop()?.toLowerCase() ?? '';
  const mime = params.mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
  if (!SOUND_ALLOWED_EXTENSIONS.has(ext) && !SOUND_ALLOWED_MIME_TYPES.has(mime)) {
    return {
      ok: false,
      reason: 'Unsupported audio format. Use MP3, WAV, OGG, M4A, or WebM.',
    };
  }
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return { ok: false, reason: 'Audio file is empty.' };
  }
  if (params.sizeBytes > SOUND_CUSTOM_MAX_BYTES) {
    return { ok: false, reason: 'Custom sound exceeds the 512 KB limit.' };
  }
  if (params.durationSeconds !== undefined) {
    if (!Number.isFinite(params.durationSeconds) || params.durationSeconds <= 0) {
      return { ok: false, reason: 'Could not verify audio playback duration.' };
    }
    if (params.durationSeconds > SOUND_CUSTOM_MAX_DURATION_SECONDS) {
      return {
        ok: false,
        reason: `Custom alert duration must be ${SOUND_CUSTOM_MAX_DURATION_SECONDS} seconds or shorter.`,
      };
    }
  }
  return { ok: true };
}

export function isPackLibraryAvailable(
  soundLibrary: Pick<SoundLibraryStatus, 'enabled' | 'downloaded'> | null | undefined,
): boolean {
  return Boolean(soundLibrary?.enabled && soundLibrary?.downloaded);
}

/**
 * Resolves the effective playback source for a cue/slot without letting locked packs mute alerts.
 */
export function resolveSoundSlotEffectiveSource(
  configuredSource: SoundSlotSource,
  packAvailable: boolean,
  hasCustomUpload: boolean,
): SoundSlotSource {
  if (configuredSource === 'mute') return 'mute';
  if (configuredSource === 'custom') {
    return hasCustomUpload ? 'custom' : 'builtin';
  }
  if (configuredSource === 'pack') {
    return packAvailable ? 'pack' : 'builtin';
  }
  return 'builtin';
}

export function createCueCooldownTracker() {
  const lastPlayedAt = new Map<string, number>();
  return {
    canPlay(key: string, cooldownMs: number, nowMs = Date.now()): boolean {
      const prev = lastPlayedAt.get(key);
      if (prev !== undefined && nowMs - prev < cooldownMs) {
        return false;
      }
      lastPlayedAt.set(key, nowMs);
      return true;
    },
    reset(): void {
      lastPlayedAt.clear();
    },
  };
}
