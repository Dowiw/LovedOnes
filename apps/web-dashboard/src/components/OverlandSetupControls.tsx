'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  BatteryCharging,
  BatteryLow,
  Check,
  Clock,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import {
  buildOverlandProfileDocument,
  OVERLAND_PRESETS,
  type OverlandPresetId,
  type OverlandStatusView,
  type PrivacyMode,
} from '@loved-ones/shared';
import type { TrackerTokenResponse } from '@/lib/api';

interface OverlandSetupControlsProps {
  trackerActive: boolean;
  trackerIssued: TrackerTokenResponse | null;
  overlandStatus: OverlandStatusView | null;
  activeGroupPrivacy?: PrivacyMode | null;
  busy: boolean;
  onSelectPreset: (preset: OverlandPresetId) => Promise<void> | void;
  onToggleAutoBatterySaver: (enabled: boolean) => Promise<void> | void;
}

const PRESET_ORDER: OverlandPresetId[] = ['battery_saver', 'balanced', 'high_detail'];

function formatAppliedTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function OverlandSetupControls({
  trackerActive,
  trackerIssued,
  overlandStatus,
  activeGroupPrivacy,
  busy,
  onSelectPreset,
  onToggleAutoBatterySaver,
}: OverlandSetupControlsProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(true);

  const setupUrl = trackerIssued?.overlandSetupUrl ?? null;

  useEffect(() => {
    if (!setupUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(setupUrl, {
      width: 176,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [setupUrl]);

  const savedPreset: OverlandPresetId = overlandStatus?.savedPreset ?? 'balanced';
  const effectivePreset: OverlandPresetId = overlandStatus?.pendingPreset ?? savedPreset;
  const autoBatterySaver = overlandStatus?.autoBatterySaver ?? false;

  function handleDownloadProfile(preset: OverlandPresetId) {
    const doc = buildOverlandProfileDocument(preset);
    const blob = new Blob([JSON.stringify(doc, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lovedones-${preset.replace('_', '-')}.overlandprofile`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-2.5">
      {/* One-tap Overland 1.4 Setup + QR + Profile Download */}
      {setupUrl && (
        <div className="space-y-2 rounded-lg border border-zinc-200/80 bg-zinc-50 p-2.5 text-[10px] dark:border-zinc-700 dark:bg-zinc-800/80">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              Overland 1.4 Quick Setup
            </span>
            <button
              type="button"
              onClick={() => setShowQr((v) => !v)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <QrCode className="h-3 w-3" />
              {showQr ? 'Hide QR' : 'Show QR'}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <a
              href={setupUrl}
              className="lo-press inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <ExternalLink className="h-3 w-3" />
              Open in Overland
            </a>
            <button
              type="button"
              onClick={() => handleDownloadProfile('balanced')}
              className="lo-press inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Download className="h-3 w-3" />
              .overlandprofile
            </button>
          </div>

          {showQr && qrDataUrl && (
            <div className="flex flex-col items-center gap-1 rounded-lg border border-zinc-200/80 bg-white p-2 dark:border-zinc-700 dark:bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt="Overland 1.4 setup QR code"
                className="h-36 w-36"
              />
              <span className="text-[9px] font-medium text-zinc-500">
                Scan on iPhone to configure Overland with Bearer auth
              </span>
            </div>
          )}
        </div>
      )}

      {/* Remote Tracking Presets & Auto Battery Saver */}
      {trackerActive && (
        <div className="space-y-2 rounded-lg border border-zinc-200/80 bg-zinc-50/80 p-2.5 text-[10px] dark:border-zinc-700 dark:bg-zinc-800/60">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              Overland Tracking Preset
            </span>
            <button
              type="button"
              onClick={() => handleDownloadProfile(savedPreset)}
              title="Download .overlandprofile"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <Download className="h-3 w-3" />
              Profile
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            {PRESET_ORDER.map((id) => {
              const def = OVERLAND_PRESETS[id];
              const active = effectivePreset === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  onClick={() => void onSelectPreset(id)}
                  className={`lo-press rounded-md px-1.5 py-1.5 text-[10px] font-semibold transition disabled:opacity-60 ${
                    active
                      ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                  }`}
                >
                  {def.label}
                </button>
              );
            })}
          </div>

          <p className="text-[10px] leading-snug text-zinc-500 dark:text-zinc-400">
            {OVERLAND_PRESETS[effectivePreset].summary}
          </p>

          {/* Pending / Applied status */}
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            {busy ? (
              <span className="inline-flex items-center gap-1 text-zinc-500">
                <Loader2 className="h-3 w-3 animate-spin" />
                Updating...
              </span>
            ) : overlandStatus?.pendingPreset ? (
              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                <Clock className="h-3 w-3" />
                Waiting for next check-in ({OVERLAND_PRESETS[overlandStatus.pendingPreset].label})
              </span>
            ) : overlandStatus?.lastAppliedPreset && overlandStatus.lastAppliedAt ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                <Check className="h-3 w-3" />
                Applied {OVERLAND_PRESETS[overlandStatus.lastAppliedPreset].label} at{' '}
                {formatAppliedTime(overlandStatus.lastAppliedAt)}
              </span>
            ) : null}

            {overlandStatus?.batterySaverActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                <BatteryLow className="h-2.5 w-2.5" />
                Battery Saver active
              </span>
            )}
          </div>

          {/* Non-intrusive FUZZED privacy suggestion */}
          {activeGroupPrivacy === 'FUZZED' && effectivePreset !== 'battery_saver' && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-sky-200/80 bg-sky-50/80 px-2 py-1.5 text-[10px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-200">
              <span className="inline-flex items-center gap-1 leading-snug">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                Fuzzed (~1 km) active. Battery Saver saves GPS power.
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSelectPreset('battery_saver')}
                className="shrink-0 rounded bg-sky-700 px-2 py-0.5 text-[9px] font-semibold text-white hover:bg-sky-800"
              >
                Use
              </button>
            </div>
          )}

          {/* Opt-in Auto Battery Saver */}
          <label className="flex cursor-pointer items-start gap-2 border-t border-zinc-200/70 pt-2 text-[10px] text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={autoBatterySaver}
              disabled={busy}
              onChange={(e) => void onToggleAutoBatterySaver(e.target.checked)}
              className="mt-0.5 rounded border-zinc-300 dark:border-zinc-700"
            />
            <span className="leading-snug">
              <span className="inline-flex items-center gap-1 font-semibold text-zinc-900 dark:text-zinc-100">
                <BatteryCharging className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                Auto Battery Saver
              </span>{' '}
              (switches to Battery Saver at &lt;= 30% unplugged; restores when charging &gt; 30% or at &gt;= 50%)
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
