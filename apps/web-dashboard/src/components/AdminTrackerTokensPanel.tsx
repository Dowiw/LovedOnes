'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  BatteryLow,
  Check,
  Clock,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  OVERLAND_PRESETS,
  type AdminTrackerTokenItem,
  type OverlandPresetId,
} from '@loved-ones/shared';
import {
  apiAdminListTrackerTokens,
  apiAdminPushOverlandPreset,
  apiAdminRevokeTrackerToken,
} from '@/lib/api';

interface AdminTrackerTokensPanelProps {
  accessToken: string;
}

const PRESETS: OverlandPresetId[] = ['battery_saver', 'balanced', 'high_detail'];

function formatTtlDays(ttlSeconds: number): string {
  const days = Math.max(1, Math.ceil(ttlSeconds / 86400));
  return `${days}d left`;
}

function formatTimeShort(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminTrackerTokensPanel({ accessToken }: AdminTrackerTokensPanelProps) {
  const [tokens, setTokens] = useState<AdminTrackerTokenItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiAdminListTrackerTokens(accessToken);
      setTokens(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tracker tokens');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  async function handlePushPreset(userId: string, username: string, preset: OverlandPresetId) {
    setBusyKey(`push-${userId}-${preset}`);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiAdminPushOverlandPreset(accessToken, userId, { preset });
      setTokens((prev) =>
        prev.map((item) => (item.userId === userId ? { ...item, overland: res.overland } : item)),
      );
      setFeedback(
        `Queued ${OVERLAND_PRESETS[preset].label} for ${username} (applies on next check-in).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue preset');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRevoke(userId: string, username: string) {
    setBusyKey(`revoke-${userId}`);
    setError(null);
    setFeedback(null);
    try {
      await apiAdminRevokeTrackerToken(accessToken, userId);
      setConfirmRevokeId(null);
      setTokens((prev) => prev.filter((item) => item.userId !== userId));
      setFeedback(`Revoked tracker token for ${username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke tracker token');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="rounded-xl border border-zinc-200/80 bg-white/95 p-5 shadow-sm backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            <KeyRound className="h-4 w-4 text-zinc-700 dark:text-zinc-300" />
            Tracker Tokens &amp; Overland Presets ({tokens.length})
          </div>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Inspect active HTTP tracker tokens, force-push a one-shot Overland preset, or revoke tokens.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadTokens()}
          className="lo-press inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      <div className="mt-4">
        {loading && tokens.length === 0 ? (
          <div className="flex items-center gap-2 py-4 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading active tracker tokens...
          </div>
        ) : tokens.length === 0 ? (
          <p className="py-3 text-xs text-zinc-500 dark:text-zinc-400">
            No active HTTP tracker tokens.
          </p>
        ) : (
          <div className="space-y-2.5">
            {tokens.map((item) => {
              const ov = item.overland;
              return (
                <div
                  key={item.userId}
                  className="flex flex-col gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/40 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                        {item.username}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        {item.email}
                      </span>
                      <span className="rounded-full bg-zinc-200/80 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        {formatTtlDays(item.ttlSeconds)}
                      </span>
                      {ov.lastBatteryLevel !== null && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          {ov.lastBatteryState === 'charging' || ov.lastBatteryState === 'full' ? (
                            <BatteryCharging className="h-3 w-3 text-emerald-600" />
                          ) : ov.lastBatteryLevel <= 30 ? (
                            <BatteryLow className="h-3 w-3 text-amber-600" />
                          ) : null}
                          {ov.lastBatteryLevel}%
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span>
                        Saved: <strong className="text-zinc-800 dark:text-zinc-200">{OVERLAND_PRESETS[ov.savedPreset].label}</strong>
                      </span>
                      {ov.pendingPreset ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                          <Clock className="h-3 w-3" />
                          Pending {OVERLAND_PRESETS[ov.pendingPreset].label}
                        </span>
                      ) : ov.lastAppliedPreset ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <Check className="h-3 w-3" />
                          Applied {OVERLAND_PRESETS[ov.lastAppliedPreset].label} ({formatTimeShort(ov.lastAppliedAt)})
                        </span>
                      ) : (
                        <span>Not yet checked in</span>
                      )}
                      <span>Auto Saver: {ov.autoBatterySaver ? 'On' : 'Off'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {PRESETS.map((preset) => {
                      const active = (ov.pendingPreset ?? ov.savedPreset) === preset;
                      const pushing = busyKey === `push-${item.userId}-${preset}`;
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handlePushPreset(item.userId, item.username, preset)}
                          className={`lo-press rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                            active
                              ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                              : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                          }`}
                        >
                          {pushing ? 'Queuing...' : OVERLAND_PRESETS[preset].label}
                        </button>
                      );
                    })}

                    {confirmRevokeId === item.userId ? (
                      <div className="flex items-center gap-1 pl-1">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleRevoke(item.userId, item.username)}
                          className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {busyKey === `revoke-${item.userId}` ? 'Revoking...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => setConfirmRevokeId(item.userId)}
                        title="Revoke tracker token"
                        className="ml-1 inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
