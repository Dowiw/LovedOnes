'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  Compass,
  Edit3,
  Film,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Paperclip,
  Play,
  Plus,
  Route as RouteIcon,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  resolveEffectiveTripStatus,
  TRIP_DELETED_PLACEHOLDER_TEXT,
  type GroupPlace,
  type GroupRole,
  type LocationVideoSnippet,
  type SystemRole,
  type TripAssetItem,
  type TripDetail,
  type TripRsvpStatus,
  type TripStopInput,
  type TripSummary,
} from '@loved-ones/shared';
import {
  formatBytes,
  getChatAttachmentUrl,
  getLocationVideoStreamUrl,
} from '@/lib/api';
import {
  apiCreateTrip,
  apiDeleteTrip,
  apiGetTripDetail,
  apiListGroupAttachments,
  apiListTrips,
  apiPinTripAsset,
  apiSnapshotTripTrail,
  apiUnpinTripAsset,
  apiUpdateTrip,
  apiUpsertTripRsvp,
  type GroupAttachmentListItem,
} from '@/lib/tripsApi';

export interface TripsPanelProps {
  accessToken: string;
  groupId: string;
  currentUserId: string;
  myGroupRole: GroupRole;
  mySystemRole: SystemRole;
  places: GroupPlace[];
  moments: LocationVideoSnippet[];
  initialPlace?: GroupPlace | null;
  onClearInitialPlace?: () => void;
  pickedStopCoords?: { latitude: number; longitude: number; nonce: number } | null;
  resumeEditorNonce?: number;
  onStartPickStop?: () => void;
  onClearPickedStop?: () => void;
  onReplayTrip: (trip: TripDetail) => void;
  onOpenLightbox?: (img: { url: string; alt: string; filename?: string }) => void;
  onOpenMoment?: (snippet: LocationVideoSnippet) => void;
  onClose?: () => void;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(val: string): string {
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

function formatDateRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  const sameDay =
    s.getFullYear() === e.getFullYear() &&
    s.getMonth() === e.getMonth() &&
    s.getDate() === e.getDate();
  const sDate = s.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const eDate = e.toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (sameDay) {
    return `${sDate}, ${s.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to ${e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  return `${sDate} to ${eDate}`;
}

function statusBadgeClasses(status: 'ACTIVE' | 'PLANNED' | 'ARCHIVED'): string {
  if (status === 'ACTIVE') {
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300';
  }
  if (status === 'PLANNED') {
    return 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300';
  }
  return 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
}

function isImageMime(mime: string | null | undefined): boolean {
  return Boolean(mime && mime.startsWith('image/'));
}

function isVideoMime(mime: string | null | undefined): boolean {
  return Boolean(mime && mime.startsWith('video/'));
}

export function TripsPanel({
  accessToken,
  groupId,
  currentUserId,
  myGroupRole,
  mySystemRole,
  places,
  moments,
  initialPlace,
  onClearInitialPlace,
  pickedStopCoords,
  resumeEditorNonce = 0,
  onStartPickStop,
  onClearPickedStop,
  onReplayTrip,
  onOpenLightbox,
  onOpenMoment,
  onClose,
}: TripsPanelProps) {
  const isSpectator = myGroupRole === 'SPECTATOR';
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [tripDetail, setTripDetail] = useState<TripDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<TripDetail | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [attachments, setAttachments] = useState<GroupAttachmentListItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Editor form state
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formStart, setFormStart] = useState('');
  const [formEnd, setFormEnd] = useState('');
  const [formAutoSave, setFormAutoSave] = useState(true);
  const [formStops, setFormStops] = useState<TripStopInput[]>([]);
  const [customStopLabel, setCustomStopLabel] = useState('');
  const [customStopLat, setCustomStopLat] = useState('');
  const [customStopLon, setCustomStopLon] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const refreshTrips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiListTrips(accessToken, groupId);
      setTrips(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load trips.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, groupId]);

  useEffect(() => {
    setSelectedTripId(null);
    setTripDetail(null);
    void refreshTrips();
  }, [groupId, refreshTrips]);

  const openTripDetail = useCallback(
    async (tripId: string) => {
      setSelectedTripId(tripId);
      setDetailLoading(true);
      setError(null);
      setNotice(null);
      try {
        const detail = await apiGetTripDetail(accessToken, groupId, tripId);
        setTripDetail(detail);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load trip details.');
      } finally {
        setDetailLoading(false);
      }
    },
    [accessToken, groupId],
  );

  const openNewTripEditor = useCallback(
    (seedPlace?: GroupPlace | null) => {
      const now = new Date();
      const later = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
      setEditingTrip(null);
      setFormTitle(seedPlace ? `${seedPlace.name} Trip` : '');
      setFormDescription('');
      setFormStart(toDatetimeLocalValue(now.toISOString()));
      setFormEnd(toDatetimeLocalValue(later.toISOString()));
      setFormAutoSave(true);
      setFormStops(
        seedPlace
          ? [
              {
                placeId: seedPlace.id,
                label: seedPlace.name,
                latitude: seedPlace.latitude,
                longitude: seedPlace.longitude,
                sortOrder: 0,
              },
            ]
          : [],
      );
      setFormError(null);
      setEditorOpen(true);
    },
    [],
  );

  useEffect(() => {
    if (initialPlace && !isSpectator) {
      openNewTripEditor(initialPlace);
      onClearInitialPlace?.();
    }
  }, [initialPlace, isSpectator, openNewTripEditor, onClearInitialPlace]);

  useEffect(() => {
    if (!pickedStopCoords) return;
    setFormStops((prev) => [
      ...prev,
      {
        label: `Stop ${prev.length + 1}`,
        latitude: Number(pickedStopCoords.latitude.toFixed(6)),
        longitude: Number(pickedStopCoords.longitude.toFixed(6)),
        sortOrder: prev.length,
      },
    ]);
    setFormError(null);
    setEditorOpen(true);
    onClearPickedStop?.();
  }, [pickedStopCoords, onClearPickedStop]);

  useEffect(() => {
    if (resumeEditorNonce > 0) {
      setEditorOpen(true);
    }
  }, [resumeEditorNonce]);

  function openEditTripEditor(detail: TripDetail) {
    setEditingTrip(detail);
    setFormTitle(detail.title);
    setFormDescription(detail.description ?? '');
    setFormStart(toDatetimeLocalValue(detail.startAt));
    setFormEnd(toDatetimeLocalValue(detail.endAt));
    setFormAutoSave(detail.myAutoSaveEnabled);
    setFormStops(
      detail.stops.map((s, idx) => ({
        placeId: s.placeId,
        label: s.label,
        latitude: s.latitude,
        longitude: s.longitude,
        sortOrder: idx,
        plannedAt: s.plannedAt,
        notes: s.notes,
      })),
    );
    setFormError(null);
    setEditorOpen(true);
  }

  async function handleSaveTrip(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const title = formTitle.trim();
    if (!title) {
      setFormError('Please enter a trip title.');
      return;
    }
    const startAt = fromDatetimeLocalValue(formStart);
    const endAt = fromDatetimeLocalValue(formEnd);
    if (Date.parse(endAt) < Date.parse(startAt)) {
      setFormError('End date must be on or after start date.');
      return;
    }
    const stops = formStops.map((s, idx) => ({ ...s, sortOrder: idx }));
    setBusyAction('save-trip');
    try {
      const saved = editingTrip
        ? await apiUpdateTrip(accessToken, editingTrip.id, {
            groupId,
            title,
            description: formDescription.trim() || null,
            startAt,
            endAt,
            stops,
          })
        : await apiCreateTrip(accessToken, {
            groupId,
            title,
            description: formDescription.trim() || null,
            startAt,
            endAt,
            stops,
            autoSaveEnabled: formAutoSave,
          });
      setEditorOpen(false);
      setEditingTrip(null);
      setTripDetail(saved);
      setSelectedTripId(saved.id);
      setNotice(editingTrip ? 'Trip updated.' : 'Trip created.');
      await refreshTrips();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save trip.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteTrip(tripId: string) {
    setBusyAction('delete-trip');
    setError(null);
    try {
      await apiDeleteTrip(accessToken, groupId, tripId);
      setConfirmDeleteId(null);
      if (selectedTripId === tripId) {
        setSelectedTripId(null);
        setTripDetail(null);
      }
      setNotice('Trip deleted. Original chat messages and Moments were kept.');
      await refreshTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete trip.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRsvpChange(
    tripId: string,
    rsvpStatus: TripRsvpStatus,
    autoSaveEnabled?: boolean,
  ) {
    setBusyAction(`rsvp-${tripId}`);
    setError(null);
    try {
      const updated = await apiUpsertTripRsvp(
        accessToken,
        groupId,
        tripId,
        rsvpStatus,
        autoSaveEnabled,
      );
      setTrips((prev) =>
        prev.map((t) =>
          t.id === tripId
            ? {
                ...t,
                myRsvpStatus: updated.myRsvpStatus,
                myAutoSaveEnabled: updated.myAutoSaveEnabled,
                participantCount: updated.participantCount,
              }
            : t,
        ),
      );
      if (tripDetail?.id === tripId) {
        setTripDetail(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update RSVP.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSnapshotTrail(tripId: string) {
    setBusyAction('snapshot');
    setError(null);
    setNotice(null);
    try {
      const res = await apiSnapshotTripTrail(accessToken, groupId, tripId);
      setTripDetail(res.trip);
      setNotice(`Trail snapshot saved (${res.pointCount} points, ${formatBytes(res.snapshotBytes)}).`);
      await refreshTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save trail snapshot.');
    } finally {
      setBusyAction(null);
    }
  }

  async function openMediaPicker() {
    setPickerOpen(true);
    setPickerLoading(true);
    setError(null);
    try {
      const list = await apiListGroupAttachments(accessToken, groupId);
      setAttachments(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load group media.');
    } finally {
      setPickerLoading(false);
    }
  }

  async function handlePinAsset(
    kind: 'chat_attachment' | 'location_video',
    id: string,
  ) {
    if (!tripDetail) return;
    setBusyAction(`pin-${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiPinTripAsset(accessToken, tripDetail.id, {
        groupId,
        assetType: kind,
        ...(kind === 'chat_attachment' ? { chatAttachmentId: id } : { locationVideoId: id }),
      });
      setTripDetail(res.trip);
      setNotice('Saved to trip.');
      await refreshTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save item to trip.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUnpinAsset(assetId: string) {
    if (!tripDetail) return;
    setBusyAction(`unpin-${assetId}`);
    setError(null);
    try {
      const updated = await apiUnpinTripAsset(accessToken, groupId, tripDetail.id, assetId);
      setTripDetail(updated);
      await refreshTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove item from trip.');
    } finally {
      setBusyAction(null);
    }
  }

  const activeAutoSaveTrip = useMemo(() => {
    return trips.find((t) => {
      const status = resolveEffectiveTripStatus(t);
      return status === 'ACTIVE' && (t.myRsvpStatus === 'GOING' || t.myRsvpStatus === 'MAYBE');
    }) ?? null;
  }, [trips]);

  const groupedTrips = useMemo(() => {
    const active: TripSummary[] = [];
    const upcoming: TripSummary[] = [];
    const past: TripSummary[] = [];
    for (const t of trips) {
      const eff = resolveEffectiveTripStatus(t);
      if (eff === 'ACTIVE') active.push(t);
      else if (eff === 'PLANNED') upcoming.push(t);
      else past.push(t);
    }
    return { active, upcoming, past };
  }, [trips]);

  const pinnedAttachmentIds = useMemo(
    () => new Set((tripDetail?.assets ?? []).map((a) => a.chatAttachmentId).filter(Boolean)),
    [tripDetail],
  );
  const pinnedMomentIds = useMemo(
    () => new Set((tripDetail?.assets ?? []).map((a) => a.locationVideoId).filter(Boolean)),
    [tripDetail],
  );

  const canDeleteSelectedTrip = Boolean(
    tripDetail &&
      !isSpectator &&
      (tripDetail.createdBy === currentUserId ||
        myGroupRole === 'ADMIN' ||
        mySystemRole === 'HOST_ADMIN'),
  );

  function addPlaceStop(place: GroupPlace) {
    if (formStops.some((s) => s.placeId === place.id)) return;
    setFormStops((prev) => [
      ...prev,
      {
        placeId: place.id,
        label: place.name,
        latitude: place.latitude,
        longitude: place.longitude,
        sortOrder: prev.length,
      },
    ]);
  }

  function addCustomStop() {
    const label = customStopLabel.trim();
    const lat = Number(customStopLat);
    const lon = Number(customStopLon);
    if (!label || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setFormError('Enter a valid stop label, latitude (-90 to 90), and longitude (-180 to 180).');
      return;
    }
    setFormError(null);
    setFormStops((prev) => [
      ...prev,
      { label, latitude: lat, longitude: lon, sortOrder: prev.length },
    ]);
    setCustomStopLabel('');
    setCustomStopLat('');
    setCustomStopLon('');
  }

  function renderAssetTile(asset: TripAssetItem) {
    if (asset.isDeleted) {
      return (
        <div
          key={asset.id}
          className="flex aspect-square flex-col items-center justify-center rounded-lg border border-zinc-200 bg-zinc-200/80 p-3 text-center text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
        >
          <span>{TRIP_DELETED_PLACEHOLDER_TEXT}</span>
        </div>
      );
    }

    const isMoment = asset.assetType === 'location_video' && asset.locationVideoId;
    const isAttachment = asset.assetType === 'chat_attachment' && asset.chatAttachmentId;
    const url = isMoment
      ? getLocationVideoStreamUrl(groupId, asset.locationVideoId!)
      : isAttachment
        ? getChatAttachmentUrl(groupId, asset.chatAttachmentId!)
        : null;
    const isImg = isAttachment && isImageMime(asset.mimeType);
    const isVid = isMoment || (isAttachment && isVideoMime(asset.mimeType));

    const handleOpen = () => {
      if (!url) return;
      if (isMoment && onOpenMoment) {
        const matched = moments.find((m) => m.id === asset.locationVideoId);
        if (matched) {
          onOpenMoment(matched);
          return;
        }
      }
      if (isImg && onOpenLightbox) {
        onOpenLightbox({
          url,
          alt: asset.caption ?? asset.originalFilename ?? 'Trip photo',
          filename: asset.originalFilename ?? undefined,
        });
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    };

    return (
      <div
        key={asset.id}
        className="group relative flex flex-col overflow-hidden rounded-lg border border-zinc-200/80 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <button
          type="button"
          onClick={handleOpen}
          className="relative flex aspect-square w-full items-center justify-center overflow-hidden bg-zinc-900/5 text-zinc-500 dark:bg-zinc-800/60 dark:text-zinc-400"
        >
          {isImg && url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={asset.originalFilename ?? 'Trip photo'}
              className="h-full w-full object-cover transition group-hover:scale-105"
            />
          ) : isVid ? (
            <div className="flex flex-col items-center gap-1">
              <Film className="h-6 w-6" />
              <span className="text-[10px] font-medium">
                {isMoment ? 'Moment' : 'Video'}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 px-2 text-center">
              <Paperclip className="h-5 w-5" />
              <span className="line-clamp-2 text-[10px]">{asset.originalFilename ?? 'File'}</span>
            </div>
          )}
        </button>
        <div className="flex items-center justify-between gap-1 px-2 py-1 text-[10px] text-zinc-500 dark:text-zinc-400">
          <span className="truncate font-mono">{formatBytes(asset.byteSize)}</span>
          {!isSpectator && (
            <button
              type="button"
              disabled={busyAction === `unpin-${asset.id}`}
              onClick={() => void handleUnpinAsset(asset.id)}
              title="Remove from trip"
              className="rounded p-0.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    );
  }

  function renderTripCard(trip: TripSummary) {
    const eff = resolveEffectiveTripStatus(trip);
    return (
      <button
        key={trip.id}
        type="button"
        onClick={() => void openTripDetail(trip.id)}
        className="w-full rounded-xl border border-zinc-200/80 bg-white/95 p-3 text-left shadow-sm transition hover:border-zinc-300 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/95 dark:hover:border-zinc-700"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              {trip.title}
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
              <Calendar className="h-3 w-3 shrink-0" />
              <span className="truncate">{formatDateRange(trip.startAt, trip.endAt)}</span>
            </div>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${statusBadgeClasses(eff)}`}>
            {eff}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-zinc-500 dark:text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3 w-3" />
            {trip.stopCount} stops
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3 w-3" />
            {trip.participantCount}
          </span>
          <span className="inline-flex items-center gap-1">
            <ImageIcon className="h-3 w-3" />
            {trip.assetCount} media
          </span>
          <span className="ml-auto font-mono">
            {formatBytes(trip.pinnedAssetBytes + trip.pinnedTrailBytes)}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className="flex max-h-[calc(100dvh-10rem)] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white/95 shadow-xl backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-950/95">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-2">
          {selectedTripId ? (
            <button
              type="button"
              onClick={() => {
                setSelectedTripId(null);
                setTripDetail(null);
                setNotice(null);
                setError(null);
              }}
              className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              aria-label="Back to trips"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          ) : (
            <Compass className="h-4 w-4 shrink-0 text-zinc-700 dark:text-zinc-300" />
          )}
          <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            {selectedTripId ? tripDetail?.title ?? 'Trip' : 'Group Trips'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {!selectedTripId && !isSpectator && (
            <button
              type="button"
              onClick={() => openNewTripEditor(null)}
              className="lo-press inline-flex items-center gap-1 rounded-lg bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Plus className="h-3.5 w-3.5" />
              New Trip
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close trips panel"
              className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Feedback banners */}
      {error && (
        <div className="mx-3 mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="mx-3 mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/60 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {!selectedTripId ? (
          <div className="space-y-3">
            {/* Quiet Auto-save Banner for active RSVP'd trip */}
            {activeAutoSaveTrip && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                <span className="truncate font-medium">
                  Auto-save to {activeAutoSaveTrip.title}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={activeAutoSaveTrip.myAutoSaveEnabled}
                  disabled={busyAction === `rsvp-${activeAutoSaveTrip.id}`}
                  onClick={() =>
                    void handleRsvpChange(
                      activeAutoSaveTrip.id,
                      activeAutoSaveTrip.myRsvpStatus ?? 'GOING',
                      !activeAutoSaveTrip.myAutoSaveEnabled,
                    )
                  }
                  className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                    activeAutoSaveTrip.myAutoSaveEnabled
                      ? 'bg-emerald-600'
                      : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
                      activeAutoSaveTrip.myAutoSaveEnabled ? 'left-4' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
            )}

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading trips...
              </div>
            ) : trips.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center dark:border-zinc-800">
                <Compass className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  No trips planned yet.
                </p>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Plan a trip to collect stops, photos, Moments, and replayable trails in one place.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {groupedTrips.active.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="px-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Active ({groupedTrips.active.length})
                    </h3>
                    {groupedTrips.active.map(renderTripCard)}
                  </section>
                )}
                {groupedTrips.upcoming.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Upcoming ({groupedTrips.upcoming.length})
                    </h3>
                    {groupedTrips.upcoming.map(renderTripCard)}
                  </section>
                )}
                {groupedTrips.past.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Past &amp; Archived ({groupedTrips.past.length})
                    </h3>
                    {groupedTrips.past.map(renderTripCard)}
                  </section>
                )}
              </div>
            )}
          </div>
        ) : detailLoading || !tripDetail ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading trip...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary header */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusBadgeClasses(
                    resolveEffectiveTripStatus(tripDetail),
                  )}`}
                >
                  {resolveEffectiveTripStatus(tripDetail)}
                </span>
                <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                  {formatBytes(tripDetail.pinnedAssetBytes + tripDetail.pinnedTrailBytes)} archived
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                <Calendar className="h-3.5 w-3.5 shrink-0" />
                {formatDateRange(tripDetail.startAt, tripDetail.endAt)}
              </div>
              {tripDetail.description && (
                <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {tripDetail.description}
                </p>
              )}
            </div>

            {/* Primary actions */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onReplayTrip(tripDetail)}
                className="lo-press inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Play className="h-3 w-3" />
                Replay Trip Timelapse
              </button>
              {!isSpectator && (
                <>
                  <button
                    type="button"
                    disabled={busyAction === 'snapshot'}
                    onClick={() => void handleSnapshotTrail(tripDetail.id)}
                    className="lo-press inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    {busyAction === 'snapshot' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RouteIcon className="h-3 w-3" />
                    )}
                    Save Trail Snapshot
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditTripEditor(tripDetail)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Edit3 className="h-3 w-3" />
                    Edit
                  </button>
                </>
              )}
              {canDeleteSelectedTrip && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(tripDetail.id)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/50"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              )}
            </div>

            {confirmDeleteId === tripDetail.id && (
              <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-[11px] text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200">
                <p>
                  Delete this trip? Original chat messages and Moments will stay intact.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction === 'delete-trip'}
                    onClick={() => void handleDeleteTrip(tripDetail.id)}
                    className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {busyAction === 'delete-trip' ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* RSVP & Auto-save (available to spectators too) */}
            <section className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">Your RSVP</span>
                <span className="text-zinc-500 dark:text-zinc-400">
                  {tripDetail.participantCount} going/maybe
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['GOING', 'MAYBE', 'DECLINED'] as TripRsvpStatus[]).map((status) => {
                  const active = tripDetail.myRsvpStatus === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      disabled={busyAction === `rsvp-${tripDetail.id}`}
                      onClick={() => void handleRsvpChange(tripDetail.id, status)}
                      className={`rounded-lg py-1.5 text-[11px] font-semibold transition ${
                        active
                          ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {status === 'GOING' ? 'Going' : status === 'MAYBE' ? 'Maybe' : 'Declined'}
                    </button>
                  );
                })}
              </div>
              <label className="flex cursor-pointer items-center justify-between pt-1 text-[11px] text-zinc-700 dark:text-zinc-300">
                <span>Auto-save to {tripDetail.title}</span>
                <input
                  type="checkbox"
                  checked={tripDetail.myAutoSaveEnabled}
                  disabled={busyAction === `rsvp-${tripDetail.id}`}
                  onChange={(e) =>
                    void handleRsvpChange(
                      tripDetail.id,
                      tripDetail.myRsvpStatus ?? 'GOING',
                      e.target.checked,
                    )
                  }
                  className="rounded border-zinc-300 dark:border-zinc-700"
                />
              </label>
            </section>

            {/* Stops */}
            <section className="space-y-1.5">
              <h4 className="px-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Stops ({tripDetail.stops.length})
              </h4>
              {tripDetail.stops.length === 0 ? (
                <p className="text-[11px] text-zinc-400">No stops added.</p>
              ) : (
                <div className="space-y-1.5">
                  {tripDetail.stops.map((stop, idx) => (
                    <div
                      key={stop.id}
                      className="flex items-start gap-2 rounded-lg border border-zinc-100 bg-zinc-50/70 px-2.5 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/60"
                    >
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-[9px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                          {stop.label}
                        </div>
                        {stop.notes && (
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                            {stop.notes}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Media Pool */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="px-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Media Pool ({tripDetail.assets.length})
                </h4>
                {!isSpectator && (
                  <button
                    type="button"
                    onClick={() => void openMediaPicker()}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Plus className="h-3 w-3" />
                    Save to Trip
                  </button>
                )}
              </div>
              {tripDetail.assets.length === 0 ? (
                <p className="rounded-lg border border-dashed border-zinc-200 py-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800">
                  No photos, videos, or Moments saved to this trip yet.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {tripDetail.assets.map(renderAssetTile)}
                </div>
              )}
            </section>

            {/* Snapshot indicator */}
            <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
              {tripDetail.hasTrailSnapshot
                ? `Trail snapshot pinned (${tripDetail.pinnedTrailSnapshot?.length ?? 0} points, ${formatBytes(tripDetail.pinnedTrailBytes)}).`
                : 'No trail snapshot pinned yet. Replay uses live history within this date range.'}
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Trip Modal (portaled to document.body so backdrop-blur/overflow-hidden never traps fixed positioning) */}
      {editorOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditorOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          >
            <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex shrink-0 items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
                <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {editingTrip ? 'Edit Trip' : 'Plan a Trip'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  aria-label="Close trip editor"
                  className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form
                onSubmit={(e) => void handleSaveTrip(e)}
                className="flex min-h-0 flex-1 flex-col text-xs"
              >
                <div className="flex-1 space-y-3 overflow-y-auto p-4">
                  {formError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
                      {formError}
                    </div>
                  )}
                  <label className="block space-y-1">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">Trip Title</span>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder="Weekend in Lisbon"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">
                      Description (optional)
                    </span>
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                      placeholder="Notes, meetup info, or itinerary highlights"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                  </label>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">Starts</span>
                      <input
                        type="datetime-local"
                        required
                        value={formStart}
                        onChange={(e) => setFormStart(e.target.value)}
                        className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">Ends</span>
                      <input
                        type="datetime-local"
                        required
                        value={formEnd}
                        onChange={(e) => setFormEnd(e.target.value)}
                        className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                      />
                    </label>
                  </div>

                  {!editingTrip && (
                    <label className="flex items-center gap-2 text-[11px] text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={formAutoSave}
                        onChange={(e) => setFormAutoSave(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700"
                      />
                      Auto-save my new Moments and chat media during this trip
                    </label>
                  )}

                  {/* Stops picker */}
                  <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                        Stops ({formStops.length})
                      </span>
                      {onStartPickStop && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditorOpen(false);
                            onStartPickStop();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[10px] font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <MapPin className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          Pick on map
                        </button>
                      )}
                    </div>
                    {places.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {places.map((p) => {
                          const added = formStops.some((s) => s.placeId === p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={added}
                              onClick={() => addPlaceStop(p)}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium transition ${
                                added
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                              }`}
                            >
                              {added ? (
                                <Check className="h-2.5 w-2.5" />
                              ) : (
                                <Plus className="h-2.5 w-2.5" />
                              )}
                              {p.name}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1.5">
                      <input
                        type="text"
                        placeholder="Custom stop"
                        value={customStopLabel}
                        onChange={(e) => setCustomStopLabel(e.target.value)}
                        className="col-span-3 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <input
                        type="number"
                        step="any"
                        placeholder="Lat"
                        value={customStopLat}
                        onChange={(e) => setCustomStopLat(e.target.value)}
                        className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 font-mono text-[11px] dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <input
                        type="number"
                        step="any"
                        placeholder="Lon"
                        value={customStopLon}
                        onChange={(e) => setCustomStopLon(e.target.value)}
                        className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 font-mono text-[11px] dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <button
                        type="button"
                        onClick={addCustomStop}
                        className="rounded-lg border border-zinc-200 bg-zinc-100 px-2 py-1.5 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      >
                        Add Stop
                      </button>
                    </div>

                    {formStops.length > 0 && (
                      <div className="space-y-1.5">
                        {formStops.map((s, idx) => (
                          <div
                            key={`${idx}-${s.latitude}-${s.longitude}`}
                            className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 px-2 py-1.5 text-[11px] dark:bg-zinc-900"
                          >
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-[9px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
                              {idx + 1}
                            </span>
                            <input
                              type="text"
                              value={s.label}
                              maxLength={120}
                              onChange={(e) => {
                                const nextLabel = e.target.value;
                                setFormStops((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, label: nextLabel } : item,
                                  ),
                                );
                              }}
                              aria-label={`Stop ${idx + 1} name`}
                              className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-[11px] font-medium text-zinc-900 focus:border-zinc-300 focus:bg-white focus:outline-none dark:text-zinc-100 dark:focus:border-zinc-700 dark:focus:bg-zinc-950"
                            />
                            <span className="hidden shrink-0 font-mono text-[9px] text-zinc-400 sm:inline">
                              {s.latitude.toFixed(4)}, {s.longitude.toFixed(4)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setFormStops((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label={`Remove stop ${s.label}`}
                              className="shrink-0 text-rose-500 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setEditorOpen(false)}
                    className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'save-trip'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-4 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
                  >
                    {busyAction === 'save-trip' && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {editingTrip ? 'Save Changes' : 'Create Trip'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Save to Trip Media Picker Modal (portaled to document.body) */}
      {pickerOpen &&
        tripDetail &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setPickerOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          >
            <div className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex shrink-0 items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
                <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Save to {tripDetail.title}
                </h3>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  aria-label="Close media picker"
                  className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
                {pickerLoading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-zinc-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading group media...
                  </div>
                ) : (
                  <>
                    <section className="space-y-2">
                      <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        <Camera className="h-3.5 w-3.5" />
                        Moments ({moments.length})
                      </h4>
                      {moments.length === 0 ? (
                        <p className="text-[11px] text-zinc-400">No Moments in this group yet.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {moments.map((m) => {
                            const pinned = pinnedMomentIds.has(m.id);
                            return (
                              <div
                                key={m.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-900"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                    {m.caption || `Moment by ${m.username}`}
                                  </div>
                                  <div className="font-mono text-[10px] text-zinc-500">
                                    {m.username} · {formatBytes(m.byteSize)}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={pinned || busyAction === `pin-${m.id}`}
                                  onClick={() => void handlePinAsset('location_video', m.id)}
                                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
                                    pinned
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950'
                                  }`}
                                >
                                  {pinned
                                    ? 'Saved'
                                    : busyAction === `pin-${m.id}`
                                      ? 'Saving...'
                                      : 'Save'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    <section className="space-y-2">
                      <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        <Paperclip className="h-3.5 w-3.5" />
                        Chat Attachments ({attachments.length})
                      </h4>
                      {attachments.length === 0 ? (
                        <p className="text-[11px] text-zinc-400">
                          No chat media in this group yet.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {attachments.map((att) => {
                            const pinned = pinnedAttachmentIds.has(att.id);
                            return (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-900"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                    {att.originalFilename}
                                  </div>
                                  <div className="font-mono text-[10px] text-zinc-500">
                                    {att.kind} · {formatBytes(att.byteSize)}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={pinned || busyAction === `pin-${att.id}`}
                                  onClick={() => void handlePinAsset('chat_attachment', att.id)}
                                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
                                    pinned
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950'
                                  }`}
                                >
                                  {pinned
                                    ? 'Saved'
                                    : busyAction === `pin-${att.id}`
                                      ? 'Saving...'
                                      : 'Save'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
