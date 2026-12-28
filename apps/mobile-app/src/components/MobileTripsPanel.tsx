import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  Compass,
  Edit3,
  Film,
  Image as ImageIcon,
  MapPin,
  Paperclip,
  Play,
  Plus,
  Route as RouteIcon,
  Trash2,
  Users,
  X,
} from 'lucide-react-native';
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
import { useSafeAreaInsets } from '../services/safeArea';
import {
  formatMobileTripBytes,
  mobileCreateTrip,
  mobileDeleteTrip,
  mobileGetTripDetail,
  mobileListGroupAttachments,
  mobileListTrips,
  mobilePinTripAsset,
  mobileSnapshotTripTrail,
  mobileUnpinTripAsset,
  mobileUpdateTrip,
  mobileUpsertTripRsvp,
  type MobileAuthedFetch,
  type MobileGroupAttachmentItem,
} from '../services/tripsApi';
import { APP_FONTS } from './ui/fonts';
import type { MobileUiTokens } from './ui/m3-tokens';
import { SwitchPill } from './ui/segmented-control';

export interface MobileTripsPanelProps {
  tokens: MobileUiTokens;
  serverUrl: string;
  accessToken: string;
  authedFetch: MobileAuthedFetch;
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
  onOpenAttachmentImage: (att: { id: string; originalFilename: string }) => void;
  onOpenMoment: (snippet: LocationVideoSnippet) => void;
  onOpenChatVideo?: (asset: TripAssetItem) => void;
}

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseLocalDateTimeInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatTripDateRange(startIso: string, endIso: string): string {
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

function isImageMime(mime: string | null | undefined): boolean {
  return Boolean(mime && mime.startsWith('image/'));
}

function isVideoMime(mime: string | null | undefined): boolean {
  return Boolean(mime && mime.startsWith('video/'));
}

export function MobileTripsPanel({
  tokens,
  serverUrl,
  accessToken,
  authedFetch,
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
  onOpenAttachmentImage,
  onOpenMoment,
  onOpenChatVideo,
}: MobileTripsPanelProps) {
  const insets = useSafeAreaInsets();
  const isSpectator = myGroupRole === 'SPECTATOR';
  const s = useMemo(() => createStyles(tokens), [tokens]);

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
  const [attachments, setAttachments] = useState<MobileGroupAttachmentItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Plan / Edit form state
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
      const list = await mobileListTrips(authedFetch, groupId);
      setTrips(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load trips.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch, groupId]);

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
      setConfirmDeleteId(null);
      try {
        const detail = await mobileGetTripDetail(authedFetch, groupId, tripId);
        setTripDetail(detail);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load trip details.');
      } finally {
        setDetailLoading(false);
      }
    },
    [authedFetch, groupId],
  );

  const openNewTripEditor = useCallback((seedPlace?: GroupPlace | null) => {
    const now = new Date();
    const later = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    setEditingTrip(null);
    setFormTitle(seedPlace ? `${seedPlace.name} Trip` : '');
    setFormDescription('');
    setFormStart(toLocalDateTimeInput(now.toISOString()));
    setFormEnd(toLocalDateTimeInput(later.toISOString()));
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
    setCustomStopLabel('');
    setCustomStopLat('');
    setCustomStopLon('');
    setFormError(null);
    setEditorOpen(true);
  }, []);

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
    setFormStart(toLocalDateTimeInput(detail.startAt));
    setFormEnd(toLocalDateTimeInput(detail.endAt));
    setFormAutoSave(detail.myAutoSaveEnabled);
    setFormStops(
      detail.stops.map((stop, idx) => ({
        placeId: stop.placeId,
        label: stop.label,
        latitude: stop.latitude,
        longitude: stop.longitude,
        sortOrder: idx,
        plannedAt: stop.plannedAt,
        notes: stop.notes,
      })),
    );
    setCustomStopLabel('');
    setCustomStopLat('');
    setCustomStopLon('');
    setFormError(null);
    setEditorOpen(true);
  }

  async function handleSaveTrip() {
    setFormError(null);
    const title = formTitle.trim();
    if (!title) {
      setFormError('Please enter a trip title.');
      return;
    }
    const startAt = parseLocalDateTimeInput(formStart);
    const endAt = parseLocalDateTimeInput(formEnd);
    if (!startAt || !endAt) {
      setFormError('Enter dates as YYYY-MM-DD HH:MM.');
      return;
    }
    if (Date.parse(endAt) < Date.parse(startAt)) {
      setFormError('End date must be on or after start date.');
      return;
    }
    const stops = formStops.map((st, idx) => ({ ...st, sortOrder: idx }));
    setBusyAction('save-trip');
    try {
      const saved = editingTrip
        ? await mobileUpdateTrip(authedFetch, editingTrip.id, {
            groupId,
            title,
            description: formDescription.trim() || null,
            startAt,
            endAt,
            stops,
          })
        : await mobileCreateTrip(authedFetch, {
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
      await mobileDeleteTrip(authedFetch, groupId, tripId);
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
      const updated = await mobileUpsertTripRsvp(
        authedFetch,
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
      const res = await mobileSnapshotTripTrail(authedFetch, groupId, tripId);
      setTripDetail(res.trip);
      setNotice(
        `Trail snapshot saved (${res.pointCount} points, ${formatMobileTripBytes(res.snapshotBytes)}).`,
      );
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
      const list = await mobileListGroupAttachments(authedFetch, groupId);
      setAttachments(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load group media.');
    } finally {
      setPickerLoading(false);
    }
  }

  async function handlePinAsset(kind: 'chat_attachment' | 'location_video', id: string) {
    if (!tripDetail) return;
    setBusyAction(`pin-${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await mobilePinTripAsset(authedFetch, tripDetail.id, {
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
      const updated = await mobileUnpinTripAsset(authedFetch, groupId, tripDetail.id, assetId);
      setTripDetail(updated);
      await refreshTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove item from trip.');
    } finally {
      setBusyAction(null);
    }
  }

  const activeAutoSaveTrip = useMemo(() => {
    return (
      trips.find((t) => {
        const eff = resolveEffectiveTripStatus(t);
        return eff === 'ACTIVE' && (t.myRsvpStatus === 'GOING' || t.myRsvpStatus === 'MAYBE');
      }) ?? null
    );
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
    if (formStops.some((st) => st.placeId === place.id)) return;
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
    if (
      !label ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      setFormError('Enter a stop label, latitude (-90 to 90), and longitude (-180 to 180).');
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

  function statusBadgeStyle(status: 'ACTIVE' | 'PLANNED' | 'ARCHIVED') {
    if (status === 'ACTIVE') {
      return {
        bg: tokens.isDark ? 'rgba(6, 78, 59, 0.7)' : '#d1fae5',
        fg: tokens.isDark ? '#6ee7b7' : '#065f46',
      };
    }
    if (status === 'PLANNED') {
      return {
        bg: tokens.isDark ? 'rgba(12, 74, 110, 0.7)' : '#e0f2fe',
        fg: tokens.isDark ? '#7dd3fc' : '#075985',
      };
    }
    return {
      bg: tokens.trackBg,
      fg: tokens.palette.inkSubtle,
    };
  }

  function renderTripCard(trip: TripSummary) {
    const eff = resolveEffectiveTripStatus(trip);
    const badge = statusBadgeStyle(eff);
    return (
      <TouchableOpacity
        key={trip.id}
        activeOpacity={0.85}
        onPress={() => void openTripDetail(trip.id)}
        style={s.tripCard}
      >
        <View style={s.rowBetween}>
          <View style={s.flexOne}>
            <Text style={s.tripTitle} numberOfLines={1}>
              {trip.title}
            </Text>
            <View style={s.dateRow}>
              <Calendar size={11} color={tokens.palette.inkSubtle} />
              <Text style={s.metaText} numberOfLines={1}>
                {formatTripDateRange(trip.startAt, trip.endAt)}
              </Text>
            </View>
          </View>
          <View style={[s.statusPill, { backgroundColor: badge.bg }]}>
            <Text style={[s.statusPillText, { color: badge.fg }]}>{eff}</Text>
          </View>
        </View>
        <View style={s.tripStatsRow}>
          <View style={s.statChip}>
            <MapPin size={11} color={tokens.palette.inkSubtle} />
            <Text style={s.statText}>{trip.stopCount} stops</Text>
          </View>
          <View style={s.statChip}>
            <Users size={11} color={tokens.palette.inkSubtle} />
            <Text style={s.statText}>{trip.participantCount}</Text>
          </View>
          <View style={s.statChip}>
            <ImageIcon size={11} color={tokens.palette.inkSubtle} />
            <Text style={s.statText}>{trip.assetCount} media</Text>
          </View>
          <Text style={s.bytesText}>
            {formatMobileTripBytes(trip.pinnedAssetBytes + trip.pinnedTrailBytes)}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  function renderAssetTile(asset: TripAssetItem) {
    if (asset.isDeleted) {
      return (
        <View key={asset.id} style={s.deletedTile}>
          <Text style={s.deletedTileText}>{TRIP_DELETED_PLACEHOLDER_TEXT}</Text>
        </View>
      );
    }

    const isMoment = asset.assetType === 'location_video' && Boolean(asset.locationVideoId);
    const isAttachment = asset.assetType === 'chat_attachment' && Boolean(asset.chatAttachmentId);
    const isImg = isAttachment && isImageMime(asset.mimeType);
    const isVid = isMoment || (isAttachment && isVideoMime(asset.mimeType));
    const attachmentUri =
      isAttachment && asset.chatAttachmentId
        ? `${serverUrl}/api/realtime/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(asset.chatAttachmentId)}`
        : null;

    const handleOpen = () => {
      if (isMoment && asset.locationVideoId) {
        const matched = moments.find((m) => m.id === asset.locationVideoId);
        if (matched) {
          onOpenMoment(matched);
          return;
        }
        onOpenMoment({
          id: asset.locationVideoId,
          userId: asset.addedBy ?? currentUserId,
          username: asset.addedByUsername ?? 'Member',
          latitude: asset.latitude ?? 0,
          longitude: asset.longitude ?? 0,
          placeId: null,
          placeName: null,
          locationLabel: null,
          caption: asset.caption ?? null,
          mimeType: asset.mimeType ?? 'video/mp4',
          byteSize: asset.byteSize,
          durationMs: asset.durationMs ?? 0,
          recordedAt: asset.recordedAt ?? asset.createdAt,
          createdAt: asset.createdAt,
          groupIds: [groupId],
          isFuzzed: false,
        });
        return;
      }
      if (isImg && asset.chatAttachmentId) {
        onOpenAttachmentImage({
          id: asset.chatAttachmentId,
          originalFilename: asset.originalFilename ?? 'photo.jpg',
        });
        return;
      }
      if (isVid && onOpenChatVideo) {
        onOpenChatVideo(asset);
      }
    };

    return (
      <View key={asset.id} style={s.assetTile}>
        <TouchableOpacity activeOpacity={0.85} onPress={handleOpen} style={s.assetPreview}>
          {isImg && attachmentUri ? (
            <Image
              source={{
                uri: attachmentUri,
                headers: { Authorization: `Bearer ${accessToken}` },
              }}
              style={s.assetImg}
              resizeMode="cover"
            />
          ) : isVid ? (
            <View style={s.assetPlaceholder}>
              <Film size={20} color={tokens.palette.inkSubtle} />
              <Text style={s.assetPlaceholderLabel}>{isMoment ? 'Moment' : 'Video'}</Text>
            </View>
          ) : (
            <View style={s.assetPlaceholder}>
              <Paperclip size={18} color={tokens.palette.inkSubtle} />
              <Text style={s.assetPlaceholderLabel} numberOfLines={2}>
                {asset.originalFilename ?? 'File'}
              </Text>
            </View>
          )}
        </TouchableOpacity>
        <View style={s.assetFooter}>
          <Text style={s.assetBytes} numberOfLines={1}>
            {formatMobileTripBytes(asset.byteSize)}
          </Text>
          {!isSpectator && (
            <TouchableOpacity
              disabled={busyAction === `unpin-${asset.id}`}
              onPress={() => void handleUnpinAsset(asset.id)}
              accessibilityLabel="Remove item from trip"
              style={s.assetRemoveBtn}
            >
              <X size={12} color={tokens.palette.errorText} />
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={s.container}>
      {/* Sub-header for detail back button or New Trip action */}
      <View style={s.subHeader}>
        {selectedTripId ? (
          <TouchableOpacity
            style={s.backBtn}
            onPress={() => {
              setSelectedTripId(null);
              setTripDetail(null);
              setError(null);
              setNotice(null);
              setConfirmDeleteId(null);
            }}
          >
            <ChevronLeft size={16} color={tokens.palette.ink} />
            <Text style={s.backBtnText} numberOfLines={1}>
              {tripDetail?.title ?? 'Back to Trips'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={s.titleRow}>
            <Compass size={14} color={tokens.palette.inkSubtle} />
            <Text style={s.sectionHeading}>Group Trips</Text>
          </View>
        )}
        {!selectedTripId && !isSpectator && (
          <TouchableOpacity
            activeOpacity={0.85}
            style={s.primarySmallBtn}
            onPress={() => openNewTripEditor(null)}
          >
            <Plus size={13} color={tokens.activeFg} />
            <Text style={s.primarySmallBtnText}>New Trip</Text>
          </TouchableOpacity>
        )}
      </View>

      {error ? (
        <View style={s.errorBanner}>
          <Text selectable style={s.errorText}>
            {error}
          </Text>
        </View>
      ) : null}

      {notice ? (
        <View style={s.noticeBanner}>
          <Text style={s.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {!selectedTripId ? (
        <View style={s.listContainer}>
          {/* Quiet Auto-save toggle when a trip is active and user is RSVP'd */}
          {activeAutoSaveTrip ? (
            <View style={s.autoSaveBanner}>
              <Text style={s.autoSaveText} numberOfLines={1}>
                Auto-save to {activeAutoSaveTrip.title}
              </Text>
              <SwitchPill
                tokens={tokens}
                checked={activeAutoSaveTrip.myAutoSaveEnabled}
                onToggle={() =>
                  void handleRsvpChange(
                    activeAutoSaveTrip.id,
                    activeAutoSaveTrip.myRsvpStatus ?? 'GOING',
                    !activeAutoSaveTrip.myAutoSaveEnabled,
                  )
                }
                accessibilityLabel={`Auto-save to ${activeAutoSaveTrip.title}`}
              />
            </View>
          ) : null}

          {loading ? (
            <View style={s.centerBox}>
              <ActivityIndicator size="small" color={tokens.palette.ink} />
              <Text style={s.metaText}>Loading trips...</Text>
            </View>
          ) : trips.length === 0 ? (
            <View style={s.emptyBox}>
              <Compass size={22} color={tokens.palette.inkSubtle} />
              <Text style={s.emptyTitle}>No trips planned yet.</Text>
              <Text style={s.emptyDesc}>
                Plan a trip to collect stops, photos, Moments, and replayable trails in one place.
              </Text>
            </View>
          ) : (
            <View style={s.groupsStack}>
              {groupedTrips.active.length > 0 && (
                <View style={s.groupSection}>
                  <Text style={s.groupHeaderActive}>Active ({groupedTrips.active.length})</Text>
                  {groupedTrips.active.map(renderTripCard)}
                </View>
              )}
              {groupedTrips.upcoming.length > 0 && (
                <View style={s.groupSection}>
                  <Text style={s.groupHeader}>Upcoming ({groupedTrips.upcoming.length})</Text>
                  {groupedTrips.upcoming.map(renderTripCard)}
                </View>
              )}
              {groupedTrips.past.length > 0 && (
                <View style={s.groupSection}>
                  <Text style={s.groupHeader}>Past &amp; Archived ({groupedTrips.past.length})</Text>
                  {groupedTrips.past.map(renderTripCard)}
                </View>
              )}
            </View>
          )}
        </View>
      ) : detailLoading || !tripDetail ? (
        <View style={s.centerBox}>
          <ActivityIndicator size="small" color={tokens.palette.ink} />
          <Text style={s.metaText}>Loading trip...</Text>
        </View>
      ) : (
        <View style={s.detailContainer}>
          {/* Status + Archived Bytes + Date Range */}
          <View style={s.rowBetween}>
            {(() => {
              const eff = resolveEffectiveTripStatus(tripDetail);
              const badge = statusBadgeStyle(eff);
              return (
                <View style={[s.statusPill, { backgroundColor: badge.bg }]}>
                  <Text style={[s.statusPillText, { color: badge.fg }]}>{eff}</Text>
                </View>
              );
            })()}
            <Text style={s.bytesText}>
              {formatMobileTripBytes(tripDetail.pinnedAssetBytes + tripDetail.pinnedTrailBytes)}{' '}
              archived
            </Text>
          </View>

          <View style={s.dateRow}>
            <Calendar size={12} color={tokens.palette.inkSubtle} />
            <Text style={s.metaText}>
              {formatTripDateRange(tripDetail.startAt, tripDetail.endAt)}
            </Text>
          </View>

          {tripDetail.description ? (
            <Text style={s.descriptionText}>{tripDetail.description}</Text>
          ) : null}

          {/* Primary Actions */}
          <View style={s.actionsWrap}>
            <TouchableOpacity
              activeOpacity={0.85}
              style={s.primaryBtn}
              onPress={() => onReplayTrip(tripDetail)}
            >
              <Play size={12} color={tokens.activeFg} />
              <Text style={s.primaryBtnText}>Replay Trip</Text>
            </TouchableOpacity>
            {!isSpectator && (
              <>
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={busyAction === 'snapshot'}
                  style={s.secondaryBtn}
                  onPress={() => void handleSnapshotTrail(tripDetail.id)}
                >
                  {busyAction === 'snapshot' ? (
                    <ActivityIndicator size="small" color={tokens.palette.ink} />
                  ) : (
                    <RouteIcon size={12} color={tokens.palette.ink} />
                  )}
                  <Text style={s.secondaryBtnText}>Save Snapshot</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.85}
                  style={s.secondaryBtn}
                  onPress={() => openEditTripEditor(tripDetail)}
                >
                  <Edit3 size={12} color={tokens.palette.ink} />
                  <Text style={s.secondaryBtnText}>Edit</Text>
                </TouchableOpacity>
              </>
            )}
            {canDeleteSelectedTrip && (
              <TouchableOpacity
                activeOpacity={0.85}
                style={s.dangerBtn}
                onPress={() => setConfirmDeleteId(tripDetail.id)}
              >
                <Trash2 size={12} color={tokens.palette.errorText} />
                <Text style={s.dangerBtnText}>Delete</Text>
              </TouchableOpacity>
            )}
          </View>

          {confirmDeleteId === tripDetail.id ? (
            <View style={s.confirmBox}>
              <Text style={s.confirmText}>
                Delete this trip? Original chat messages and Moments will stay intact.
              </Text>
              <View style={s.confirmActions}>
                <TouchableOpacity
                  disabled={busyAction === 'delete-trip'}
                  style={s.confirmDeleteBtn}
                  onPress={() => void handleDeleteTrip(tripDetail.id)}
                >
                  <Text style={s.confirmDeleteText}>
                    {busyAction === 'delete-trip' ? 'Deleting...' : 'Confirm Delete'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={s.secondaryBtn}
                  onPress={() => setConfirmDeleteId(null)}
                >
                  <Text style={s.secondaryBtnText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {/* RSVP & Auto-save (Spectators can RSVP too) */}
          <View style={s.rsvpCard}>
            <View style={s.rowBetween}>
              <Text style={s.rsvpHeading}>Your RSVP</Text>
              <Text style={s.metaText}>{tripDetail.participantCount} going/maybe</Text>
            </View>
            <View style={s.rsvpRow}>
              {(['GOING', 'MAYBE', 'DECLINED'] as TripRsvpStatus[]).map((status) => {
                const active = tripDetail.myRsvpStatus === status;
                return (
                  <TouchableOpacity
                    key={status}
                    disabled={busyAction === `rsvp-${tripDetail.id}`}
                    style={[s.rsvpBtn, active && s.rsvpBtnActive]}
                    onPress={() => void handleRsvpChange(tripDetail.id, status)}
                  >
                    <Text style={[s.rsvpBtnText, active && s.rsvpBtnTextActive]}>
                      {status === 'GOING' ? 'Going' : status === 'MAYBE' ? 'Maybe' : 'Declined'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={s.autoSaveRow}>
              <Text style={s.autoSaveLabel} numberOfLines={1}>
                Auto-save to {tripDetail.title}
              </Text>
              <SwitchPill
                tokens={tokens}
                checked={tripDetail.myAutoSaveEnabled}
                onToggle={() =>
                  void handleRsvpChange(
                    tripDetail.id,
                    tripDetail.myRsvpStatus ?? 'GOING',
                    !tripDetail.myAutoSaveEnabled,
                  )
                }
                accessibilityLabel={`Auto-save to ${tripDetail.title}`}
              />
            </View>
          </View>

          {/* Stops */}
          <View style={s.block}>
            <Text style={s.groupHeader}>Stops ({tripDetail.stops.length})</Text>
            {tripDetail.stops.length === 0 ? (
              <Text style={s.metaText}>No stops added.</Text>
            ) : (
              <View style={s.stopsStack}>
                {tripDetail.stops.map((stop, idx) => (
                  <View key={stop.id} style={s.stopItem}>
                    <View style={s.stopBadge}>
                      <Text style={s.stopBadgeText}>{idx + 1}</Text>
                    </View>
                    <View style={s.flexOne}>
                      <Text style={s.stopLabel} numberOfLines={1}>
                        {stop.label}
                      </Text>
                      {stop.notes ? <Text style={s.metaText}>{stop.notes}</Text> : null}
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* Media Pool */}
          <View style={s.block}>
            <View style={s.rowBetween}>
              <Text style={s.groupHeader}>Media Pool ({tripDetail.assets.length})</Text>
              {!isSpectator && (
                <TouchableOpacity
                  style={s.saveToTripBtn}
                  onPress={() => void openMediaPicker()}
                >
                  <Plus size={12} color={tokens.palette.ink} />
                  <Text style={s.saveToTripText}>Save to Trip</Text>
                </TouchableOpacity>
              )}
            </View>
            {tripDetail.assets.length === 0 ? (
              <View style={s.emptyMediaBox}>
                <Text style={s.metaText}>
                  No photos, videos, or Moments saved to this trip yet.
                </Text>
              </View>
            ) : (
              <View style={s.mediaGrid}>{tripDetail.assets.map(renderAssetTile)}</View>
            )}
          </View>

          <Text style={s.snapshotNote}>
            {tripDetail.hasTrailSnapshot
              ? `Trail snapshot pinned (${tripDetail.pinnedTrailSnapshot?.length ?? 0} points, ${formatMobileTripBytes(tripDetail.pinnedTrailBytes)}).`
              : 'No trail snapshot pinned yet. Replay uses live history within this date range.'}
          </Text>
        </View>
      )}

      {/* Plan / Edit Trip Modal */}
      <Modal
        visible={editorOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setEditorOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={s.modalBackdrop}
        >
          <View
            style={[
              s.modalCard,
              { paddingBottom: Math.max(16, insets.bottom + 8) },
            ]}
          >
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>{editingTrip ? 'Edit Trip' : 'Plan a Trip'}</Text>
              <TouchableOpacity
                onPress={() => setEditorOpen(false)}
                accessibilityLabel="Close trip editor"
                style={s.modalCloseBtn}
              >
                <X size={18} color={tokens.palette.errorText} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={s.modalScroll}
              contentContainerStyle={s.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              {formError ? (
                <View style={s.errorBanner}>
                  <Text selectable style={s.errorText}>
                    {formError}
                  </Text>
                </View>
              ) : null}

              <View style={s.fieldBlock}>
                <Text style={s.fieldLabel}>Trip Title</Text>
                <TextInput
                  value={formTitle}
                  onChangeText={setFormTitle}
                  placeholder="Weekend in Lisbon"
                  placeholderTextColor={tokens.palette.inkMuted}
                  maxLength={120}
                  style={s.textInput}
                />
              </View>

              <View style={s.fieldBlock}>
                <Text style={s.fieldLabel}>Description (optional)</Text>
                <TextInput
                  value={formDescription}
                  onChangeText={setFormDescription}
                  placeholder="Notes, meetup info, or itinerary highlights"
                  placeholderTextColor={tokens.palette.inkMuted}
                  maxLength={1000}
                  multiline
                  numberOfLines={2}
                  style={[s.textInput, s.textArea]}
                />
              </View>

              <View style={s.twoColRow}>
                <View style={[s.fieldBlock, s.flexOne]}>
                  <Text style={s.fieldLabel}>Starts (YYYY-MM-DD HH:MM)</Text>
                  <TextInput
                    value={formStart}
                    onChangeText={setFormStart}
                    placeholder="2026-07-10 10:00"
                    placeholderTextColor={tokens.palette.inkMuted}
                    style={[s.textInput, s.monoInput]}
                  />
                </View>
                <View style={[s.fieldBlock, s.flexOne]}>
                  <Text style={s.fieldLabel}>Ends (YYYY-MM-DD HH:MM)</Text>
                  <TextInput
                    value={formEnd}
                    onChangeText={setFormEnd}
                    placeholder="2026-07-12 18:00"
                    placeholderTextColor={tokens.palette.inkMuted}
                    style={[s.textInput, s.monoInput]}
                  />
                </View>
              </View>

              {!editingTrip && (
                <View style={s.autoSaveRow}>
                  <Text style={s.autoSaveLabel}>
                    Auto-save my new Moments and chat media
                  </Text>
                  <SwitchPill
                    tokens={tokens}
                    checked={formAutoSave}
                    onToggle={() => setFormAutoSave((v) => !v)}
                    accessibilityLabel="Auto-save new Moments and chat media"
                  />
                </View>
              )}

              {/* Stops Picker */}
              <View style={s.stopsEditorSection}>
                <View style={s.rowBetween}>
                  <Text style={s.fieldLabel}>Stops ({formStops.length})</Text>
                  {onStartPickStop ? (
                    <TouchableOpacity
                      style={s.secondaryBtn}
                      onPress={() => {
                        setEditorOpen(false);
                        onStartPickStop();
                      }}
                    >
                      <MapPin size={12} color="#059669" />
                      <Text style={s.secondaryBtnText}>Pick on map</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                {places.length > 0 && (
                  <View style={s.placeChipsWrap}>
                    {places.map((p) => {
                      const added = formStops.some((st) => st.placeId === p.id);
                      return (
                        <TouchableOpacity
                          key={p.id}
                          disabled={added}
                          onPress={() => addPlaceStop(p)}
                          style={[s.placeChip, added && s.placeChipAdded]}
                        >
                          {added ? (
                            <Check size={11} color="#059669" />
                          ) : (
                            <Plus size={11} color={tokens.palette.inkSubtle} />
                          )}
                          <Text
                            style={[s.placeChipText, added && s.placeChipTextAdded]}
                            numberOfLines={1}
                          >
                            {p.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}

                <TextInput
                  value={customStopLabel}
                  onChangeText={setCustomStopLabel}
                  placeholder="Custom stop name"
                  placeholderTextColor={tokens.palette.inkMuted}
                  style={s.textInput}
                />
                <View style={s.customStopCoordRow}>
                  <TextInput
                    value={customStopLat}
                    onChangeText={setCustomStopLat}
                    placeholder="Lat"
                    keyboardType="numbers-and-punctuation"
                    placeholderTextColor={tokens.palette.inkMuted}
                    style={[s.textInput, s.monoInput, s.flexOne]}
                  />
                  <TextInput
                    value={customStopLon}
                    onChangeText={setCustomStopLon}
                    placeholder="Lon"
                    keyboardType="numbers-and-punctuation"
                    placeholderTextColor={tokens.palette.inkMuted}
                    style={[s.textInput, s.monoInput, s.flexOne]}
                  />
                  <TouchableOpacity style={s.secondaryBtn} onPress={addCustomStop}>
                    <Text style={s.secondaryBtnText}>Add Stop</Text>
                  </TouchableOpacity>
                </View>

                {formStops.length > 0 && (
                  <View style={s.stopsStack}>
                    {formStops.map((st, idx) => (
                      <View key={`${idx}-${st.latitude}-${st.longitude}`} style={s.stopRowRemovable}>
                        <View style={s.stopBadge}>
                          <Text style={s.stopBadgeText}>{idx + 1}</Text>
                        </View>
                        <TextInput
                          value={st.label}
                          maxLength={120}
                          onChangeText={(nextLabel) =>
                            setFormStops((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, label: nextLabel } : item,
                              ),
                            )
                          }
                          accessibilityLabel={`Stop ${idx + 1} name`}
                          style={s.stopInlineInput}
                        />
                        <TouchableOpacity
                          onPress={() =>
                            setFormStops((prev) => prev.filter((_, i) => i !== idx))
                          }
                          accessibilityLabel={`Remove stop ${st.label}`}
                        >
                          <X size={14} color={tokens.palette.errorText} />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </ScrollView>

            <View style={s.modalFooter}>
              <TouchableOpacity
                style={s.secondaryBtn}
                onPress={() => setEditorOpen(false)}
              >
                <Text style={s.secondaryBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={busyAction === 'save-trip'}
                style={s.primaryBtn}
                onPress={() => void handleSaveTrip()}
              >
                {busyAction === 'save-trip' && (
                  <ActivityIndicator size="small" color={tokens.activeFg} />
                )}
                <Text style={s.primaryBtnText}>
                  {editingTrip ? 'Save Changes' : 'Create Trip'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Save to Trip Media Picker Modal */}
      <Modal
        visible={pickerOpen && Boolean(tripDetail)}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerOpen(false)}
      >
        <View style={s.modalBackdrop}>
          <View
            style={[
              s.modalCard,
              { paddingBottom: Math.max(16, insets.bottom + 8) },
            ]}
          >
            <View style={s.modalHeader}>
              <Text style={s.modalTitle} numberOfLines={1}>
                Save to {tripDetail?.title ?? 'Trip'}
              </Text>
              <TouchableOpacity
                onPress={() => setPickerOpen(false)}
                accessibilityLabel="Close media picker"
                style={s.modalCloseBtn}
              >
                <X size={18} color={tokens.palette.errorText} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={s.modalScroll}
              contentContainerStyle={s.modalScrollContent}
            >
              {pickerLoading ? (
                <View style={s.centerBox}>
                  <ActivityIndicator size="small" color={tokens.palette.ink} />
                  <Text style={s.metaText}>Loading group media...</Text>
                </View>
              ) : (
                <View style={s.groupsStack}>
                  <View style={s.groupSection}>
                    <View style={s.titleRow}>
                      <Camera size={12} color={tokens.palette.inkSubtle} />
                      <Text style={s.groupHeader}>Moments ({moments.length})</Text>
                    </View>
                    {moments.length === 0 ? (
                      <Text style={s.metaText}>No Moments in this group yet.</Text>
                    ) : (
                      moments.map((m) => {
                        const pinned = pinnedMomentIds.has(m.id);
                        const saving = busyAction === `pin-${m.id}`;
                        return (
                          <View key={m.id} style={s.pickerRow}>
                            <View style={s.flexOne}>
                              <Text style={s.stopLabel} numberOfLines={1}>
                                {m.caption || `Moment by ${m.username}`}
                              </Text>
                              <Text style={s.bytesText}>
                                {m.username} · {formatMobileTripBytes(m.byteSize)}
                              </Text>
                            </View>
                            <TouchableOpacity
                              disabled={pinned || saving}
                              style={[s.pickerSaveBtn, pinned && s.pickerSavedBtn]}
                              onPress={() => void handlePinAsset('location_video', m.id)}
                            >
                              <Text
                                style={[
                                  s.pickerSaveBtnText,
                                  pinned && s.pickerSavedBtnText,
                                ]}
                              >
                                {pinned ? 'Saved' : saving ? 'Saving...' : 'Save'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        );
                      })
                    )}
                  </View>

                  <View style={s.groupSection}>
                    <View style={s.titleRow}>
                      <Paperclip size={12} color={tokens.palette.inkSubtle} />
                      <Text style={s.groupHeader}>
                        Chat Attachments ({attachments.length})
                      </Text>
                    </View>
                    {attachments.length === 0 ? (
                      <Text style={s.metaText}>No chat media in this group yet.</Text>
                    ) : (
                      attachments.map((att) => {
                        const pinned = pinnedAttachmentIds.has(att.id);
                        const saving = busyAction === `pin-${att.id}`;
                        return (
                          <View key={att.id} style={s.pickerRow}>
                            <View style={s.flexOne}>
                              <Text style={s.stopLabel} numberOfLines={1}>
                                {att.originalFilename}
                              </Text>
                              <Text style={s.bytesText}>
                                {att.kind} · {formatMobileTripBytes(att.byteSize)}
                              </Text>
                            </View>
                            <TouchableOpacity
                              disabled={pinned || saving}
                              style={[s.pickerSaveBtn, pinned && s.pickerSavedBtn]}
                              onPress={() => void handlePinAsset('chat_attachment', att.id)}
                            >
                              <Text
                                style={[
                                  s.pickerSaveBtnText,
                                  pinned && s.pickerSavedBtnText,
                                ]}
                              >
                                {pinned ? 'Saved' : saving ? 'Saving...' : 'Save'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        );
                      })
                    )}
                  </View>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function createStyles(tokens: MobileUiTokens) {
  const { palette, isDark } = tokens;
  return StyleSheet.create({
    container: { gap: 10 },
    flexOne: { flex: 1, minWidth: 0 },
    subHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    sectionHeading: {
      fontSize: 12,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    backBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      flex: 1,
      minWidth: 0,
    },
    backBtnText: {
      fontSize: 13,
      fontFamily: APP_FONTS.bold,
      color: palette.ink,
      flex: 1,
    },
    primarySmallBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: tokens.activeBg,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    primarySmallBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: tokens.activeFg,
    },
    errorBanner: {
      backgroundColor: isDark ? 'rgba(136, 19, 55, 0.35)' : '#fff1f2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(244, 63, 94, 0.35)' : '#fecdd3',
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    errorText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.errorText,
    },
    noticeBanner: {
      backgroundColor: isDark ? 'rgba(6, 78, 59, 0.45)' : '#ecfdf5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#a7f3d0',
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noticeText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: isDark ? '#6ee7b7' : '#065f46',
    },
    listContainer: { gap: 10 },
    autoSaveBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : '#a7f3d0',
      backgroundColor: isDark ? 'rgba(6, 78, 59, 0.35)' : '#ecfdf5',
    },
    autoSaveText: {
      flex: 1,
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: isDark ? '#a7f3d0' : '#065f46',
    },
    centerBox: {
      paddingVertical: 24,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    emptyBox: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: tokens.divider,
      borderRadius: 12,
      paddingVertical: 20,
      paddingHorizontal: 14,
      alignItems: 'center',
      gap: 6,
    },
    emptyTitle: {
      fontSize: 12,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    emptyDesc: {
      fontSize: 11,
      fontFamily: APP_FONTS.regular,
      color: palette.inkSubtle,
      textAlign: 'center',
    },
    groupsStack: { gap: 12 },
    groupSection: { gap: 6 },
    groupHeader: {
      fontSize: 10,
      fontFamily: APP_FONTS.semibold,
      color: palette.inkSubtle,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    groupHeaderActive: {
      fontSize: 10,
      fontFamily: APP_FONTS.semibold,
      color: isDark ? '#34d399' : '#047857',
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    tripCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.7)' : 'rgba(255, 255, 255, 0.9)',
      padding: 10,
      gap: 8,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    tripTitle: {
      fontSize: 13,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    dateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 2,
    },
    metaText: {
      fontSize: 11,
      fontFamily: APP_FONTS.regular,
      color: palette.inkSubtle,
    },
    statusPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    statusPillText: {
      fontSize: 9,
      fontFamily: APP_FONTS.bold,
      letterSpacing: 0.4,
    },
    tripStatsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 10,
    },
    statChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    statText: {
      fontSize: 10,
      fontFamily: APP_FONTS.medium,
      color: palette.inkSubtle,
    },
    bytesText: {
      marginLeft: 'auto',
      fontSize: 10,
      fontFamily: APP_FONTS.mono,
      color: palette.inkSubtle,
    },
    detailContainer: { gap: 12 },
    descriptionText: {
      fontSize: 12,
      fontFamily: APP_FONTS.regular,
      color: palette.ink,
      lineHeight: 17,
    },
    actionsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: tokens.activeBg,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 9,
    },
    primaryBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: tokens.activeFg,
    },
    secondaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? 'rgba(39, 39, 42, 0.7)' : '#ffffff',
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 9,
    },
    secondaryBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.ink,
    },
    dangerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(244, 63, 94, 0.4)' : '#fecdd3',
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 9,
    },
    dangerBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.errorText,
    },
    confirmBox: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(244, 63, 94, 0.4)' : '#fecdd3',
      backgroundColor: isDark ? 'rgba(136, 19, 55, 0.3)' : '#fff1f2',
      padding: 10,
      gap: 8,
    },
    confirmText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.errorText,
    },
    confirmActions: {
      flexDirection: 'row',
      gap: 8,
    },
    confirmDeleteBtn: {
      backgroundColor: '#e11d48',
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 9,
    },
    confirmDeleteText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: '#ffffff',
    },
    rsvpCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: tokens.trackBg,
      padding: 10,
      gap: 8,
    },
    rsvpHeading: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    rsvpRow: {
      flexDirection: 'row',
      gap: 6,
    },
    rsvpBtn: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.8)' : '#ffffff',
    },
    rsvpBtnActive: {
      backgroundColor: tokens.activeBg,
      borderColor: tokens.activeBg,
    },
    rsvpBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    rsvpBtnTextActive: {
      color: tokens.activeFg,
    },
    autoSaveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingTop: 2,
    },
    autoSaveLabel: {
      flex: 1,
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.ink,
    },
    block: { gap: 6 },
    stopsStack: { gap: 6 },
    stopItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.55)' : 'rgba(244, 244, 245, 0.7)',
    },
    stopBadge: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: tokens.activeBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopBadgeText: {
      fontSize: 10,
      fontFamily: APP_FONTS.bold,
      color: tokens.activeFg,
    },
    stopLabel: {
      fontSize: 12,
      fontFamily: APP_FONTS.medium,
      color: palette.ink,
    },
    saveToTripBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      borderWidth: 1,
      borderColor: tokens.divider,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 7,
    },
    saveToTripText: {
      fontSize: 10,
      fontFamily: APP_FONTS.semibold,
      color: palette.ink,
    },
    emptyMediaBox: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: tokens.divider,
      borderRadius: 10,
      paddingVertical: 14,
      paddingHorizontal: 10,
      alignItems: 'center',
    },
    mediaGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    deletedTile: {
      width: '31%',
      aspectRatio: 1,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? '#3f3f46' : '#d4d4d8',
      backgroundColor: isDark ? '#27272a' : '#e4e4e7',
      padding: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    deletedTileText: {
      fontSize: 10,
      fontFamily: APP_FONTS.medium,
      color: isDark ? '#d4d4d8' : '#52525b',
      textAlign: 'center',
    },
    assetTile: {
      width: '31%',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.75)' : '#fafafa',
      overflow: 'hidden',
    },
    assetPreview: {
      width: '100%',
      aspectRatio: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(39, 39, 42, 0.6)' : '#f4f4f5',
    },
    assetImg: {
      width: '100%',
      height: '100%',
    },
    assetPlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      gap: 4,
    },
    assetPlaceholderLabel: {
      fontSize: 10,
      fontFamily: APP_FONTS.medium,
      color: palette.inkSubtle,
      textAlign: 'center',
    },
    assetFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    assetBytes: {
      fontSize: 9,
      fontFamily: APP_FONTS.mono,
      color: palette.inkSubtle,
      flex: 1,
    },
    assetRemoveBtn: {
      padding: 2,
    },
    snapshotNote: {
      fontSize: 10,
      fontFamily: APP_FONTS.regular,
      color: palette.inkSubtle,
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.55)',
      justifyContent: 'flex-end',
    },
    modalCard: {
      maxHeight: '88%',
      backgroundColor: isDark ? '#09090b' : '#ffffff',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: tokens.divider,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 13,
      borderBottomWidth: 1,
      borderBottomColor: tokens.divider,
    },
    modalTitle: {
      fontSize: 15,
      fontFamily: APP_FONTS.bold,
      color: palette.ink,
      flex: 1,
    },
    modalCloseBtn: {
      padding: 4,
    },
    modalScroll: {
      maxHeight: 460,
    },
    modalScrollContent: {
      padding: 16,
      gap: 12,
    },
    modalFooter: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: tokens.divider,
    },
    fieldBlock: { gap: 4 },
    fieldLabel: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: palette.inkSubtle,
    },
    textInput: {
      borderWidth: 1,
      borderColor: tokens.divider,
      borderRadius: 10,
      backgroundColor: isDark ? '#18181b' : '#fafafa',
      paddingHorizontal: 11,
      paddingVertical: 8,
      fontSize: 12,
      fontFamily: APP_FONTS.regular,
      color: palette.ink,
    },
    textArea: {
      minHeight: 58,
      textAlignVertical: 'top',
    },
    monoInput: {
      fontFamily: APP_FONTS.mono,
      fontSize: 11,
    },
    twoColRow: {
      flexDirection: 'row',
      gap: 8,
    },
    stopsEditorSection: {
      gap: 8,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: tokens.divider,
    },
    placeChipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    placeChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? '#18181b' : '#f4f4f5',
    },
    placeChipAdded: {
      backgroundColor: isDark ? 'rgba(6, 78, 59, 0.5)' : '#d1fae5',
      borderColor: isDark ? 'rgba(16, 185, 129, 0.4)' : '#a7f3d0',
    },
    placeChipText: {
      fontSize: 11,
      fontFamily: APP_FONTS.medium,
      color: palette.ink,
    },
    placeChipTextAdded: {
      color: isDark ? '#6ee7b7' : '#065f46',
    },
    customStopCoordRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    stopRowRemovable: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      backgroundColor: tokens.trackBg,
      paddingHorizontal: 8,
      paddingVertical: 6,
      borderRadius: 8,
    },
    stopInlineInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      fontFamily: APP_FONTS.medium,
      color: palette.ink,
      paddingVertical: 2,
      paddingHorizontal: 4,
    },
    pickerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: tokens.divider,
      backgroundColor: isDark ? '#18181b' : '#fafafa',
    },
    pickerSaveBtn: {
      backgroundColor: tokens.activeBg,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    pickerSavedBtn: {
      backgroundColor: isDark ? 'rgba(6, 78, 59, 0.6)' : '#d1fae5',
    },
    pickerSaveBtnText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: tokens.activeFg,
    },
    pickerSavedBtnText: {
      color: isDark ? '#6ee7b7' : '#065f46',
    },
  });
}
