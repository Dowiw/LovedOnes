'use client';

import {
  ChevronLeft,
  ChevronRight,
  Monitor,
  Moon,
  Palette,
  Route,
  Sun,
  Volume2,
  X,
} from 'lucide-react';
import { isSafeAvatarUrl } from '@loved-ones/shared';
import type { MapThemePreference, ResolvedMapTheme } from '@/lib/mapTheme';

export interface CustomizationsTriggerRowProps {
  accentColor: string;
  onOpen: () => void;
}

/** Compact row that drills into the nested Customizations sub-view inside quick map controls. */
export function CustomizationsTriggerRow({
  accentColor,
  onOpen,
}: CustomizationsTriggerRowProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="lo-press flex w-full items-center justify-between rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-100 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
    >
      <span className="flex items-center gap-1.5">
        <Palette className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
        Customizations
      </span>
      <span className="flex items-center gap-1.5">
        <span
          className="h-2.5 w-2.5 rounded-full border border-white/75 shadow-sm dark:border-zinc-700"
          style={{ backgroundColor: accentColor }}
        />
        <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
      </span>
    </button>
  );
}

export interface CustomizationsSubViewProps {
  username: string;
  avatarUrl?: string | null;
  mapThemePreference: MapThemePreference;
  resolvedMapTheme: ResolvedMapTheme;
  accentColor: string;
  soundMuted: boolean;
  soundVolume: number;
  onChangeMapTheme: (pref: MapThemePreference) => void;
  onBack: () => void;
  onClose?: () => void;
  onOpenInterfaceTheme: () => void;
  onOpenMapColors: () => void;
  onOpenSounds: () => void;
  onOpenAccount: () => void;
}

/** Progressive-disclosure Customizations sub-view listing Theme, Colors, Sounds, and Account actions. */
export function CustomizationsSubView({
  username,
  avatarUrl,
  mapThemePreference,
  resolvedMapTheme,
  accentColor,
  soundMuted,
  soundVolume,
  onChangeMapTheme,
  onBack,
  onClose,
  onOpenInterfaceTheme,
  onOpenMapColors,
  onOpenSounds,
  onOpenAccount,
}: CustomizationsSubViewProps) {
  const safeAvatar = isSafeAvatarUrl(avatarUrl ?? null) ? avatarUrl : null;
  const volumeLabel = soundMuted ? 'Muted' : `${Math.round(soundVolume * 100)}%`;

  return (
    <div className="lo-tab-enter space-y-2.5">
      <div className="flex items-center justify-between border-b border-zinc-100 pb-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={onBack}
          className="lo-press -ml-1 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Customizations</span>
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customizations"
            className="rounded-md p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Map / UI Theme */}
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
          {resolvedMapTheme === 'dark' ? (
            <Moon className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
          ) : (
            <Sun className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
          )}
          Theme
        </span>
        <div className="flex items-center gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
          {(
            [
              ['system', 'Auto', Monitor],
              ['light', 'Light', Sun],
              ['dark', 'Dark', Moon],
            ] as const
          ).map(([pref, label, Icon]) => (
            <button
              key={pref}
              type="button"
              onClick={() => onChangeMapTheme(pref)}
              className={`lo-press flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                mapThemePreference === pref
                  ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1 border-t border-zinc-100 pt-2 dark:border-zinc-800">
        <button
          type="button"
          onClick={onOpenInterfaceTheme}
          className="lo-press flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <span className="flex items-center gap-2">
            <Palette className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
            Theme &amp; Activity Colors
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/75 shadow-sm dark:border-zinc-700"
              style={{ backgroundColor: accentColor }}
            />
            <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenMapColors}
          className="lo-press flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <span className="flex items-center gap-2">
            <Route className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
            Trail &amp; Map Colors
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
        </button>

        <button
          type="button"
          onClick={onOpenSounds}
          className="lo-press flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <span className="flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
            Sounds &amp; Volume
          </span>
          <span className="flex items-center gap-1.5 text-[10px] font-medium text-zinc-400 dark:text-zinc-500">
            <span>{volumeLabel}</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenAccount}
          className="lo-press flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-[9px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
              {safeAvatar ? (
                <img
                  src={safeAvatar}
                  alt={username}
                  className="h-full w-full object-cover"
                />
              ) : (
                username.slice(0, 1).toUpperCase()
              )}
            </span>
            <span className="truncate">
              Account
              <span className="ml-1 text-[10px] text-zinc-400 dark:text-zinc-500">
                @{username}
              </span>
            </span>
          </span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
        </button>
      </div>
    </div>
  );
}
