'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Code2,
  Eye,
  ExternalLink,
  LogOut,
  RefreshCw,
  Shield,
  UserCheck,
} from 'lucide-react';
import type { DevAccountSummary, DevAccountsResponse } from '@loved-ones/shared';
import {
  apiDevImpersonate,
  apiFetchDevAccounts,
  DEV_PREVIEW_MODE_STORAGE_KEY,
  isDevToolsEnabled,
  loadSession,
  saveSession,
  SESSION_UPDATED_EVENT,
  type StoredSession,
} from '@/lib/api';

type PreviewMode = 'dev' | 'prod';

function readStoredPreviewMode(): PreviewMode {
  if (typeof window === 'undefined') return 'dev';
  try {
    return window.localStorage.getItem(DEV_PREVIEW_MODE_STORAGE_KEY) === 'prod' ? 'prod' : 'dev';
  } catch {
    return 'dev';
  }
}

function writeStoredPreviewMode(mode: PreviewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEV_PREVIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage failures
  }
}

function summarizeAccountRoleAndPrivacy(account: DevAccountSummary): {
  roleLabel: string;
  privacyLabel: string;
} {
  if (account.role === 'HOST_ADMIN') {
    const primaryPrivacy = account.groups[0]?.privacy ?? 'EXACT';
    return { roleLabel: 'HOST_ADMIN', privacyLabel: primaryPrivacy };
  }
  const primaryGroup = account.groups[0];
  return {
    roleLabel: primaryGroup?.role ?? 'USER',
    privacyLabel: primaryGroup?.privacy ?? 'EXACT',
  };
}

export function DevPerspectiveBar() {
  const devFlagEnabled = isDevToolsEnabled();
  const [serverReady, setServerReady] = useState(false);
  const [mode, setMode] = useState<PreviewMode>('dev');
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [devData, setDevData] = useState<DevAccountsResponse | null>(null);
  const [pathname, setPathname] = useState<string>('/');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadDevAccounts = useCallback(async () => {
    if (!devFlagEnabled) return;
    try {
      const data = await apiFetchDevAccounts();
      setDevData(data);
      setServerReady(true);
      setError(null);
    } catch {
      // Dev impersonation routes unavailable (e.g., production auth-admin-service)
      setServerReady(false);
    }
  }, [devFlagEnabled]);

  useEffect(() => {
    if (!devFlagEnabled) return;
    setMode(readStoredPreviewMode());
    setSession(loadSession());
    if (typeof window !== 'undefined') {
      setPathname(window.location.pathname || '/');
    }
    void loadDevAccounts();

    const onSessionSync = (ev: Event) => {
      const custom = ev as CustomEvent<StoredSession | null>;
      setSession(custom.detail ?? loadSession());
    };
    window.addEventListener(SESSION_UPDATED_EVENT, onSessionSync);
    return () => window.removeEventListener(SESSION_UPDATED_EVENT, onSessionSync);
  }, [devFlagEnabled, loadDevAccounts]);

  const toggleMode = useCallback(() => {
    setMode((prev) => {
      const next: PreviewMode = prev === 'dev' ? 'prod' : 'dev';
      writeStoredPreviewMode(next);
      if (next === 'prod') setOpen(false);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!devFlagEnabled || !serverReady) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        toggleMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [devFlagEnabled, serverReady, toggleMode]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const activeAccountSummary = useMemo(() => {
    if (!session?.user || !devData) return null;
    return devData.accounts.find((a) => a.id === session.user.id) ?? null;
  }, [session, devData]);

  const currentPerspectiveLabel = useMemo(() => {
    if (pathname.startsWith('/share/')) {
      return 'Guest (ShareLink)';
    }
    if (!session?.user) {
      return 'Logged out';
    }
    if (activeAccountSummary) {
      const { roleLabel, privacyLabel } = summarizeAccountRoleAndPrivacy(activeAccountSummary);
      return `${activeAccountSummary.username} · ${roleLabel} · ${privacyLabel}`;
    }
    return `${session.user.username} · ${session.user.role}`;
  }, [pathname, session, activeAccountSummary]);

  async function handleSelectAccount(account: DevAccountSummary) {
    if (switching) return;
    setSwitching(true);
    setError(null);
    try {
      const nextSession = await apiDevImpersonate(account.id);
      saveSession(nextSession);
      setOpen(false);
      if (typeof window !== 'undefined') {
        const currentPath = window.location.pathname || '/';
        const nextUrl = currentPath.startsWith('/share') ? '/' : currentPath;
        window.location.assign(nextUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch account perspective');
      setSwitching(false);
    }
  }

  function handleSelectShareLink(token: string) {
    setOpen(false);
    if (typeof window !== 'undefined') {
      window.location.assign(`/share/${encodeURIComponent(token)}`);
    }
  }

  function handleSelectLoggedOut() {
    saveSession(null);
    setOpen(false);
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  }

  if (!devFlagEnabled || !serverReady) {
    return null;
  }

  if (mode === 'prod') {
    return (
      <div className="pointer-events-none fixed left-1/2 top-[var(--lo-safe-top,0px)] z-[90] -translate-x-1/2">
        <button
          type="button"
          onClick={toggleMode}
          title="Prod preview active — click or press Alt+Shift+D to return to Developer Mode"
          aria-label="Return to Developer Mode"
          className="pointer-events-auto flex h-5 items-center gap-1 rounded-b-lg border border-t-0 border-zinc-300/70 bg-white/80 px-2.5 text-[10px] font-semibold tracking-wide text-zinc-700 opacity-50 shadow-sm backdrop-blur transition hover:opacity-100 focus:opacity-100 dark:border-zinc-700/80 dark:bg-zinc-900/85 dark:text-zinc-200"
        >
          <Code2 className="h-3 w-3 text-amber-500" />
          Dev
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="pointer-events-none fixed left-1/2 top-[calc(4.15rem+var(--lo-safe-top,0px))] z-[90] flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-col items-center md:top-[calc(0.65rem+var(--lo-safe-top,0px))]"
    >
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-amber-400/50 bg-zinc-950/92 px-1.5 py-1 text-xs text-zinc-100 shadow-[0_10px_30px_rgba(0,0,0,0.28)] backdrop-blur-xl dark:border-amber-500/40 dark:bg-zinc-900/95">
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
          <Code2 className="h-3 w-3" />
          Dev
        </span>

        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            if (!open) void loadDevAccounts();
          }}
          aria-expanded={open}
          title="Switch active user perspective"
          className="flex min-w-0 max-w-[13.5rem] items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-zinc-100 transition hover:bg-zinc-800 sm:max-w-[18rem]"
        >
          <span className="truncate">{currentPerspectiveLabel}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        </button>

        <button
          type="button"
          onClick={toggleMode}
          title="Switch to exact ./bin/start Prod UI view for this user (Alt+Shift+D)"
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/30"
        >
          <Eye className="h-3 w-3" />
          Prod
        </button>
      </div>

      {open && (
        <div className="pointer-events-auto mt-2 w-[min(21rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-zinc-700/80 bg-zinc-950/96 text-zinc-100 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Developer Mode
              </div>
              <div className="text-[11px] text-zinc-400">
                Route: <span className="font-mono text-zinc-200">{pathname}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void loadDevAccounts()}
                title="Refresh seeded accounts"
                className="rounded-lg border border-zinc-700 p-1.5 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={toggleMode}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-500"
              >
                <Eye className="h-3 w-3" />
                Prod
              </button>
            </div>
          </div>

          {error && (
            <div className="border-b border-rose-500/30 bg-rose-950/60 px-3 py-1.5 text-[11px] text-rose-200">
              {error}
            </div>
          )}

          <div className="max-h-[min(22rem,calc(100dvh-10rem))] divide-y divide-zinc-800/80 overflow-y-auto">
            <div className="p-2">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Account Perspectives ({devData?.accounts.length ?? 0})
              </div>
              {(!devData || devData.accounts.length === 0) && (
                <div className="px-2 py-2 text-xs text-zinc-400">
                  No accounts found yet. Run <code className="text-amber-300">pnpm db:seed</code>.
                </div>
              )}
              <div className="space-y-1">
                {devData?.accounts.map((acc) => {
                  const isActive =
                    !pathname.startsWith('/share/') && session?.user?.id === acc.id;
                  const { roleLabel, privacyLabel } = summarizeAccountRoleAndPrivacy(acc);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      disabled={switching}
                      onClick={() => void handleSelectAccount(acc)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                        isActive
                          ? 'bg-amber-500/15 text-amber-100 ring-1 ring-amber-400/40'
                          : 'hover:bg-zinc-800/80'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {acc.role === 'HOST_ADMIN' ? (
                            <Shield className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          )}
                          <span className="truncate text-xs font-semibold">{acc.username}</span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                            {roleLabel}
                          </span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                            {privacyLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                          {acc.groups.length > 0
                            ? acc.groups
                                .map((g) => `${g.groupName}: ${g.role}/${g.privacy}`)
                                .join(' · ')
                            : acc.email}
                        </div>
                      </div>
                      {isActive && <Check className="h-4 w-4 shrink-0 text-amber-300" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-2">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Other Perspectives & Quick Views
              </div>
              <div className="space-y-1">
                {devData?.shareLinks.map((link) => {
                  const isActiveShare = pathname === `/share/${link.token}`;
                  return (
                    <button
                      key={link.token}
                      type="button"
                      onClick={() => handleSelectShareLink(link.token)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                        isActiveShare
                          ? 'bg-amber-500/15 text-amber-100 ring-1 ring-amber-400/40'
                          : 'hover:bg-zinc-800/80'
                      }`}
                    >
                      <span className="truncate">
                        Guest ShareLink · {link.label ?? link.token}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleSelectLoggedOut}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-zinc-200 transition hover:bg-zinc-800/80"
                >
                  <span>Logged-out (Login View)</span>
                  <LogOut className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-800/80 px-1 pt-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => window.location.assign('/')}
                    className="rounded-lg border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800"
                  >
                    Map /
                  </button>
                  <button
                    type="button"
                    onClick={() => window.location.assign('/admin')}
                    className="rounded-lg border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800"
                  >
                    /admin
                  </button>
                </div>
                <span className="text-[10px] text-zinc-500">Toggle: Alt+Shift+D</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
