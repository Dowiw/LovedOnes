'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Lock,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DEFAULT_SOUND_PREFERENCES,
  isPackLibraryAvailable,
  resolveSoundSlotEffectiveSource,
  SOUND_SLOTS,
  SoundLibraryStatus,
  SoundPreferences,
  SoundSlotId,
  SoundSlotSource,
  SoundTierId,
  UISFX_ATTRIBUTION,
  UISFX_PACKS,
  UisfxPackId,
} from '@loved-ones/shared';
import { sharedAudioEngine } from '@/lib/audioEngine';
import {
  decodeAndValidateAudioFile,
  deleteCustomSoundClip,
  saveCustomSoundClip,
  StoredCustomSoundClip,
} from '@/lib/soundStorage';

interface SoundsVolumeModalProps {
  open: boolean;
  username: string;
  userId: string;
  accessToken: string;
  soundLibrary: SoundLibraryStatus;
  preferences: SoundPreferences;
  customClips: Partial<Record<SoundSlotId, StoredCustomSoundClip>>;
  onUpdatePreferences: (updater: (prev: SoundPreferences) => SoundPreferences) => void;
  onCustomClipChange: (slot: SoundSlotId, clip: StoredCustomSoundClip | null) => void;
  onResetAll: () => void;
  onClose: () => void;
}

const TIER_DEFINITIONS: readonly {
  id: SoundTierId;
  title: string;
  subtitle: string;
}[] = [
  {
    id: 'alerts',
    title: 'Alerts & Communication',
    subtitle: 'Incoming chat messages, Place announcements, check-ins, and arrival alerts',
  },
  {
    id: 'actions',
    title: 'Key Actions & Playback',
    subtitle: 'Place & profile saves, Timelapse playback, downloads, and connection changes',
  },
  {
    id: 'micro',
    title: 'UI Micro-interactions',
    subtitle: 'Tabs, group switches, modals, menus, and map snap feedback (optional)',
  },
] as const;

export function SoundsVolumeModal({
  open,
  username,
  userId,
  accessToken,
  soundLibrary,
  preferences,
  customClips,
  onUpdatePreferences,
  onCustomClipChange,
  onResetAll,
  onClose,
}: SoundsVolumeModalProps) {
  const fileInputRefs = useRef<Partial<Record<SoundSlotId, HTMLInputElement | null>>>({});
  const [slotError, setSlotError] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<SoundSlotId | null>(null);
  const [draftVolumePct, setDraftVolumePct] = useState<number | null>(null);
  const volumeCommitTimerRef = useRef<number | null>(null);

  const commitVolumePct = useCallback(
    (nextPct: number | null) => {
      if (volumeCommitTimerRef.current !== null) {
        window.clearTimeout(volumeCommitTimerRef.current);
        volumeCommitTimerRef.current = null;
      }
      if (nextPct === null) return;
      const clamped = Math.max(0, Math.min(100, Math.round(nextPct)));
      const nextVol = clamped / 100;
      setDraftVolumePct(null);
      onUpdatePreferences((prev) => ({
        ...prev,
        volume: nextVol,
        muted: nextVol === 0 ? true : prev.muted,
      }));
    },
    [onUpdatePreferences],
  );

  useEffect(() => {
    if (!open) {
      if (volumeCommitTimerRef.current !== null) {
        window.clearTimeout(volumeCommitTimerRef.current);
        volumeCommitTimerRef.current = null;
      }
      setDraftVolumePct(null);
    }
  }, [open]);

  useEffect(() => {
    setDraftVolumePct(null);
  }, [preferences.volume]);

  useEffect(() => {
    return () => {
      if (volumeCommitTimerRef.current !== null) {
        window.clearTimeout(volumeCommitTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const packAvailable = isPackLibraryAvailable(soundLibrary);
  const volumePct = draftVolumePct ?? Math.round(preferences.volume * 100);
  const effectivePreferences =
    draftVolumePct === null
      ? preferences
      : {
          ...preferences,
          volume: Math.max(0, Math.min(1, draftVolumePct / 100)),
          muted: draftVolumePct === 0 ? true : preferences.muted,
        };

  function handleClose() {
    if (draftVolumePct !== null) {
      commitVolumePct(draftVolumePct);
    }
    onClose();
  }

  async function handleTestSound() {
    await sharedAudioEngine.previewSlot({
      slot: 'chat',
      preferences: effectivePreferences,
      soundLibrary,
      accessToken,
      customClips,
    });
  }

  async function handleSelectPack(packId: UisfxPackId) {
    if (!packAvailable) return;
    onUpdatePreferences((prev) => ({
      ...prev,
      pack: packId,
      // Keep custom/mute overrides untouched while moving built-in slots onto the chosen pack
      slots: {
        chat: prev.slots.chat === 'builtin' ? 'pack' : prev.slots.chat,
        checkin: prev.slots.checkin === 'builtin' ? 'pack' : prev.slots.checkin,
        places: prev.slots.places === 'builtin' ? 'pack' : prev.slots.places,
        system: prev.slots.system === 'builtin' ? 'pack' : prev.slots.system,
      },
    }));
    await sharedAudioEngine.previewPack({
      pack: packId,
      preferences,
      soundLibrary,
      accessToken,
    });
  }

  async function handleUploadCustomClip(slot: SoundSlotId, file: File) {
    setSlotError(null);
    setUploadingSlot(slot);
    try {
      await sharedAudioEngine.unlock();
      const parsed = await decodeAndValidateAudioFile(file, (buf) =>
        sharedAudioEngine.decodeAudioDuration(buf),
      );
      const clip: StoredCustomSoundClip = {
        slot,
        ...parsed,
        updatedAt: new Date().toISOString(),
      };
      await saveCustomSoundClip(userId, clip);
      sharedAudioEngine.invalidateCustomClip(slot);
      onCustomClipChange(slot, clip);
      onUpdatePreferences((prev) => ({
        ...prev,
        slots: {
          ...prev.slots,
          [slot]: 'custom',
        },
      }));
      await sharedAudioEngine.previewSlot({
        slot,
        sourceOverride: 'custom',
        preferences,
        soundLibrary,
        accessToken,
        customClips: { ...customClips, [slot]: clip },
      });
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to validate custom audio clip');
    } finally {
      setUploadingSlot(null);
    }
  }

  async function handleRemoveCustomClip(slot: SoundSlotId) {
    setSlotError(null);
    await deleteCustomSoundClip(userId, slot);
    sharedAudioEngine.invalidateCustomClip(slot);
    onCustomClipChange(slot, null);
    onUpdatePreferences((prev) => ({
      ...prev,
      slots: {
        ...prev.slots,
        [slot]: prev.slots[slot] === 'custom' ? 'builtin' : prev.slots[slot],
      },
    }));
  }

  return (
    <div
      className="lo-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 pb-[calc(1rem+var(--lo-safe-bottom,0px))] pl-[calc(1rem+var(--lo-safe-left,0px))] pr-[calc(1rem+var(--lo-safe-right,0px))] pt-[calc(1rem+var(--lo-safe-top,0px))]"
      role="dialog"
      aria-modal="true"
      aria-label="Sounds and Volume settings"
    >
      <div className="lo-modal-in flex max-h-[calc(var(--lo-app-height,100dvh)-2rem-var(--lo-safe-top,0px)-var(--lo-safe-bottom,0px))] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_24px_60px_rgba(9,9,11,0.18)] dark:border-zinc-800 dark:bg-zinc-900">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-100 px-5 pb-3.5 pt-5 dark:border-zinc-800">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-zinc-950 dark:text-zinc-50">
              <Volume2 className="h-4 w-4" />
              Sounds &amp; Volume
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Saved locally on this browser for <span className="font-semibold">@{username}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            aria-label="Close Sounds & Volume"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4">
          {/* Master Volume & Quick Mute */}
          <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void sharedAudioEngine.unlock();
                    onUpdatePreferences((prev) => ({ ...prev, muted: !prev.muted }));
                  }}
                  className={`lo-press flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                    preferences.muted
                      ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200'
                      : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {preferences.muted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  {preferences.muted ? 'Muted' : 'Sound On'}
                </button>
                <span className="font-mono text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  {volumePct}%
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleTestSound()}
                className="lo-press flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Play className="h-3 w-3" />
                Test Sound
              </button>
            </div>
            <div className="mt-3">
              <label className="sr-only" htmlFor="master-volume-slider">
                Master Volume
              </label>
              <input
                id="master-volume-slider"
                type="range"
                min={0}
                max={100}
                value={volumePct}
                onChange={(e) => {
                  const nextPct = Number.parseInt(e.target.value, 10);
                  setDraftVolumePct(nextPct);
                  if (volumeCommitTimerRef.current !== null) {
                    window.clearTimeout(volumeCommitTimerRef.current);
                  }
                  volumeCommitTimerRef.current = window.setTimeout(() => {
                    commitVolumePct(nextPct);
                  }, 120);
                }}
                onPointerUp={() => commitVolumePct(draftVolumePct)}
                onKeyUp={() => commitVolumePct(draftVolumePct)}
                onBlur={() => commitVolumePct(draftVolumePct)}
                className="w-full accent-zinc-950 dark:accent-zinc-100"
              />
            </div>
          </div>

          {/* Sound Pack Selector (12 uisfx packs) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-zinc-950 dark:text-zinc-50">
                  UI SFX Sound Packs
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Choose a cohesive aesthetic across alerts and app interactions.
                </p>
              </div>
              {!packAvailable && (
                <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  <Lock className="h-3 w-3" />
                  Locked
                </span>
              )}
            </div>

            {!packAvailable && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2.5 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <div className="font-semibold">
                    Ask your Host Admin to download UI SFX packs in /admin
                  </div>
                  <div className="mt-0.5 text-[10px] opacity-80">
                    Built-in synthesized chimes and custom uploaded audio clips still work normally.
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {UISFX_PACKS.map((pack) => {
                const selected = packAvailable && preferences.pack === pack.id;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    disabled={!packAvailable}
                    onClick={() => void handleSelectPack(pack.id)}
                    className={`lo-press flex flex-col items-start rounded-lg border p-2.5 text-left transition ${
                      !packAvailable
                        ? 'cursor-not-allowed border-zinc-200/60 bg-zinc-50/60 opacity-55 dark:border-zinc-800/70 dark:bg-zinc-900/40'
                        : selected
                          ? 'border-zinc-950 bg-zinc-950 text-white shadow-sm dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: pack.swatch }}
                        />
                        {pack.label}
                      </span>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                      {!selected && pack.suggested && packAvailable && (
                        <span className="rounded bg-zinc-100 px-1 py-0.5 text-[9px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                          Suggested
                        </span>
                      )}
                    </div>
                    <span
                      className={`mt-1 line-clamp-2 text-[10px] leading-snug ${
                        selected
                          ? 'text-white/80 dark:text-zinc-950/75'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {pack.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4 Customizable Event Slots */}
          <div className="space-y-2.5">
            <div>
              <h3 className="text-xs font-bold text-zinc-950 dark:text-zinc-50">
                Notification &amp; Event Slots
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Customize per-alert source or upload a custom sound (&le; 512 KB, &le; 5s).
              </p>
            </div>

            {slotError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                {slotError}
              </div>
            )}

            <div className="space-y-2">
              {SOUND_SLOTS.map((slotMeta) => {
                const configured = preferences.slots[slotMeta.id];
                const clip = customClips[slotMeta.id];
                const effective = resolveSoundSlotEffectiveSource(
                  configured,
                  packAvailable,
                  Boolean(clip),
                );

                return (
                  <div
                    key={slotMeta.id}
                    className="rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-800/35"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                          {slotMeta.label}
                        </div>
                        <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {slotMeta.description}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void sharedAudioEngine.previewSlot({
                              slot: slotMeta.id,
                              preferences,
                              soundLibrary,
                              accessToken,
                              customClips,
                            })
                          }
                          title={`Preview ${slotMeta.label}`}
                          className="lo-press rounded-md border border-zinc-200 bg-white px-2 py-1 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePreferences((prev) => ({
                              ...prev,
                              slots: {
                                ...prev.slots,
                                [slotMeta.id]: DEFAULT_SOUND_PREFERENCES.slots[slotMeta.id],
                              },
                            }))
                          }
                          title={`Reset ${slotMeta.label}`}
                          className="lo-press rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2.5 grid grid-cols-4 gap-1">
                      {(
                        [
                          ['builtin', 'Built-in'],
                          ['pack', 'Pack Cue'],
                          ['custom', 'Custom'],
                          ['mute', 'Mute'],
                        ] as readonly [SoundSlotSource, string][]
                      ).map(([mode, label]) => {
                        const disabled =
                          (mode === 'pack' && !packAvailable) || (mode === 'custom' && !clip);
                        const active = effective === mode || (configured === mode && !disabled);
                        return (
                          <button
                            key={mode}
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                              onUpdatePreferences((prev) => ({
                                ...prev,
                                slots: {
                                  ...prev.slots,
                                  [slotMeta.id]: mode,
                                },
                              }))
                            }
                            className={`lo-press rounded-md px-2 py-1 text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                              active
                                ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <input
                        ref={(el) => {
                          fileInputRefs.current[slotMeta.id] = el;
                        }}
                        type="file"
                        accept=".mp3,.wav,.ogg,.m4a,.webm,audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) {
                            void handleUploadCustomClip(slotMeta.id, file);
                          }
                        }}
                      />
                      <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                        {clip ? (
                          <span className="truncate font-medium text-zinc-700 dark:text-zinc-200">
                            {clip.fileName} ({clip.durationSeconds.toFixed(1)}s ·{' '}
                            {Math.round(clip.sizeBytes / 1024)} KB)
                          </span>
                        ) : (
                          <span>No custom clip uploaded</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={uploadingSlot === slotMeta.id}
                          onClick={() => fileInputRefs.current[slotMeta.id]?.click()}
                          className="lo-press inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          <Upload className="h-3 w-3" />
                          {clip ? 'Replace' : 'Upload'}
                        </button>
                        {clip && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveCustomClip(slotMeta.id)}
                            className="lo-press inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-zinc-800 dark:text-red-400 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3-Tier Interaction Toggles */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-zinc-950 dark:text-zinc-50">
              Sound Categories (Quiet by Default)
            </h3>
            <div className="space-y-1.5">
              {TIER_DEFINITIONS.map((tier) => {
                const enabled = preferences.tiers[tier.id];
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() =>
                      onUpdatePreferences((prev) => ({
                        ...prev,
                        tiers: {
                          ...prev.tiers,
                          [tier.id]: !prev.tiers[tier.id],
                        },
                      }))
                    }
                    className="lo-press flex w-full items-center justify-between gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/50 px-3 py-2 text-left transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800/35 dark:hover:bg-zinc-800"
                  >
                    <div>
                      <div className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                        {tier.title}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                        {tier.subtitle}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        enabled
                          ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                          : 'bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reset & Attribution Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <div>
              <span>Sound effects: </span>
              <a
                href={UISFX_ATTRIBUTION.homepageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-zinc-800 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:text-zinc-200 dark:decoration-zinc-600"
              >
                {UISFX_ATTRIBUTION.name} by {UISFX_ATTRIBUTION.author}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>{' '}
              ({UISFX_ATTRIBUTION.codeLicense} / {UISFX_ATTRIBUTION.audioLicense}) ·{' '}
              <a
                href={UISFX_ATTRIBUTION.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-300 dark:decoration-zinc-600"
              >
                GitHub
              </a>
            </div>
            <button
              type="button"
              onClick={onResetAll}
              className="lo-press inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <RotateCcw className="h-3 w-3" />
              Reset defaults
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
