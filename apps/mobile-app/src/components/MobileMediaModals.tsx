import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import type {
  GroupPlace,
  GroupRole,
  LocationVideoSnippet,
  MessageAttachment,
  PrivacyMode,
  SystemRole,
} from '@loved-ones/shared';
import {
  loadCachedVideoShareGroups,
  saveCachedVideoShareGroups,
} from '../services/mediaShareCache';
import { uploadMultipartFile } from '../services/multipartUpload';
import type { OnboardingPalette } from '../services/onboardingTheme';
import { APP_FONTS } from './ui/fonts';

export interface MobileGroupOption {
  id: string;
  name: string;
  myRole?: GroupRole;
  myPrivacy?: PrivacyMode;
}

export function formatMobileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MobileAudioAttachmentRow({
  uri,
  accessToken,
  filename,
  durationMs,
  isMine,
  ui,
}: {
  uri: string;
  accessToken: string;
  filename: string;
  durationMs?: number | null;
  isMine: boolean;
  ui: OnboardingPalette;
}) {
  const player = useAudioPlayer({
    uri,
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const status = useAudioPlayerStatus(player);
  const totalSec =
    status.duration > 0
      ? Math.round(status.duration)
      : typeof durationMs === 'number' && durationMs > 0
        ? Math.max(1, Math.round(durationMs / 1000))
        : 0;
  const currentSec = Math.round(status.currentTime || 0);

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => {
        if (status.playing) {
          player.pause();
        } else {
          if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration - 0.1)) {
            void player.seekTo(0);
          }
          player.play();
        }
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 7,
        backgroundColor: isMine ? 'rgba(255,255,255,0.14)' : ui.surfaceMuted,
      }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isMine ? '#ffffff' : ui.ctaBg,
        }}
      >
        <Text
          style={{
            color: isMine ? '#09090b' : ui.ctaText,
            fontSize: 10,
            fontFamily: APP_FONTS.bold,
          }}
        >
          {status.playing ? '❚❚' : '▶'}
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 110 }}>
        <Text
          numberOfLines={1}
          style={{
            fontSize: 11,
            fontFamily: APP_FONTS.semibold,
            color: isMine ? '#ffffff' : ui.ink,
          }}
        >
          {filename}
        </Text>
        <Text
          style={{
            fontSize: 10,
            color: isMine ? 'rgba(255,255,255,0.75)' : ui.inkMuted,
            fontFamily: APP_FONTS.mono,
          }}
        >
          {totalSec > 0 ? `${currentSec}s / ${totalSec}s` : status.isLoaded ? 'Voice memo' : 'Tap to play'}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export function MobileImageLightboxModal({
  visible,
  uri,
  filename,
  accessToken,
  onClose,
}: {
  visible: boolean;
  uri: string | null;
  filename?: string;
  accessToken: string;
  onClose: () => void;
}) {
  if (!visible || !uri) return null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.lightboxBackdrop}>
        <View style={styles.lightboxTopBar}>
          <Text numberOfLines={1} style={styles.lightboxTitle}>
            {filename || 'Photo'}
          </Text>
          <TouchableOpacity onPress={onClose} style={styles.lightboxCloseBtn}>
            <Text style={styles.lightboxCloseText}>Close</Text>
          </TouchableOpacity>
        </View>
        <Image
          source={{ uri, headers: { Authorization: `Bearer ${accessToken}` } }}
          resizeMode="contain"
          style={styles.lightboxImage}
        />
      </View>
    </Modal>
  );
}

function MobileVideoPlayerBody({
  uri,
  accessToken,
}: {
  uri: string;
  accessToken: string;
}) {
  const player = useVideoPlayer(
    {
      uri,
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    (p) => {
      p.loop = false;
      p.play();
    },
  );

  return (
    <VideoView
      player={player}
      style={styles.videoPlayerView}
      nativeControls
      contentFit="contain"
    />
  );
}

export function MobileLocationVideoPlayerModal({
  snippet,
  streamUri,
  fromStory,
  accessToken,
  currentUserId,
  currentUserRole,
  serverUrl,
  ui,
  onClose,
  onDeleted,
}: {
  snippet: LocationVideoSnippet | null;
  streamUri: string | null;
  fromStory?: boolean;
  accessToken: string;
  currentUserId?: string;
  currentUserRole?: SystemRole;
  serverUrl: string;
  ui: OnboardingPalette;
  onClose: () => void;
  onDeleted: (snippetId: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setDeleting(false);
  }, [snippet?.id]);

  if (!snippet || !streamUri) return null;

  const canDelete =
    snippet.userId === currentUserId || currentUserRole === 'HOST_ADMIN';
  const contextText = snippet.isFuzzed
    ? '~1 km zone'
    : snippet.placeName ||
      snippet.locationLabel ||
      `${snippet.latitude.toFixed(4)}, ${snippet.longitude.toFixed(4)}`;

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(
        `${serverUrl}/api/realtime/location-videos/${encodeURIComponent(snippet.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      onDeleted(snippet.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete snippet');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal visible={Boolean(snippet)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={[styles.playerCard, { backgroundColor: ui.surface, borderColor: ui.border }]}>
          <View style={styles.playerHeader}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: ui.ink, fontSize: 14, fontFamily: APP_FONTS.bold }}>
                  {snippet.username}
                </Text>
                {fromStory && (
                  <View style={styles.storyTag}>
                    <Text style={styles.storyTagText}>Story Mode</Text>
                  </View>
                )}
                {snippet.isFuzzed && (
                  <View style={styles.fuzzTag}>
                    <Text style={styles.fuzzTagText}>Fuzzed</Text>
                  </View>
                )}
              </View>
              <Text style={{ color: ui.inkMuted, fontSize: 11, marginTop: 2 }}>
                {contextText} · {new Date(snippet.recordedAt).toLocaleString()}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {canDelete && (
                <TouchableOpacity
                  disabled={deleting}
                  onPress={() => void handleDelete()}
                  style={[styles.deleteBtn, deleting && { opacity: 0.5 }]}
                >
                  <Text style={styles.deleteBtnText}>{deleting ? '…' : 'Delete'}</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={onClose}
                style={[styles.doneBtn, { backgroundColor: ui.surfaceChip }]}
              >
                <Text style={{ color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold }}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.videoBox}>
            <MobileVideoPlayerBody uri={streamUri} accessToken={accessToken} />
          </View>

          {(snippet.caption || fromStory || error) && (
            <View style={{ padding: 12, gap: 4 }}>
              {snippet.caption ? (
                <Text style={{ color: ui.ink, fontSize: 13 }}>{snippet.caption}</Text>
              ) : null}
              {fromStory ? (
                <Text style={{ color: ui.inkMuted, fontSize: 11 }}>
                  Close to resume Timelapse playback.
                </Text>
              ) : null}
              {error ? <Text style={{ color: '#e11d48', fontSize: 12 }}>{error}</Text> : null}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

export function MobileShareVideoModal({
  visible,
  serverUrl,
  accessToken,
  groups,
  activeGroupId,
  places,
  selfCoord,
  pickedCoords,
  topInset,
  bottomInset,
  ui,
  onStartPickOnMap,
  onClose,
  onCreated,
}: {
  visible: boolean;
  serverUrl: string;
  accessToken: string;
  groups: MobileGroupOption[];
  activeGroupId: string | null;
  places: GroupPlace[];
  selfCoord: [number, number] | null; // [lon, lat]
  pickedCoords: { latitude: number; longitude: number } | null;
  topInset: number;
  bottomInset: number;
  ui: OnboardingPalette;
  onStartPickOnMap: () => void;
  onClose: () => void;
  onCreated: (snippet: LocationVideoSnippet) => void;
}) {
  const shareableGroups = useMemo(
    () => groups.filter((g) => g.myRole !== 'SPECTATOR'),
    [groups],
  );
  const shareableGroupIds = useMemo(
    () => shareableGroups.map((g) => g.id),
    [shareableGroups],
  );

  const [locationSource, setLocationSource] = useState<'gps' | 'map' | 'place'>('gps');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string>('');
  const [locationLabel, setLocationLabel] = useState('');
  const [caption, setCaption] = useState('');

  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState<'all' | 'custom'>('all');

  const [videoAsset, setVideoAsset] = useState<{
    uri: string;
    name: string;
    mimeType: string;
    durationMs: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    void loadCachedVideoShareGroups(shareableGroupIds, activeGroupId).then((pref) => {
      setSelectionMode(pref.mode);
      setSelectedGroupIds(pref.groupIds);
    });
  }, [visible, shareableGroupIds, activeGroupId]);

  useEffect(() => {
    if (!visible) return;
    if (pickedCoords) {
      setLocationSource('map');
    } else if (selfCoord) {
      setLocationSource('gps');
    } else if (places.length > 0) {
      setLocationSource('place');
      if (!selectedPlaceId) setSelectedPlaceId(places[0]!.id);
    }
  }, [visible, pickedCoords, selfCoord, places]);

  const isAllSelected =
    shareableGroupIds.length > 0 &&
    shareableGroupIds.every((id) => selectedGroupIds.includes(id));

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectionMode('custom');
      setSelectedGroupIds([]);
    } else {
      setSelectionMode('all');
      setSelectedGroupIds([...shareableGroupIds]);
    }
  };

  const toggleGroup = (gid: string) => {
    setSelectedGroupIds((prev) => {
      const next = prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid];
      const nowAll =
        shareableGroupIds.length > 0 &&
        shareableGroupIds.every((id) => next.includes(id));
      setSelectionMode(nowAll ? 'all' : 'custom');
      return next;
    });
  };

  const pickVideo = async (fromCamera: boolean) => {
    setError(null);
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError(fromCamera ? 'Camera permission denied.' : 'Media library permission denied.');
        return;
      }
      const res = fromCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['videos'],
            videoMaxDuration: 60,
            quality: 0.7,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['videos'],
            videoMaxDuration: 60,
            quality: 0.7,
          });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0]!;
      const durationMs =
        typeof asset.duration === 'number' && asset.duration > 0
          ? Math.min(60_000, Math.round(asset.duration))
          : 1000;
      const name = asset.fileName || `moment-${Date.now()}.mp4`;
      const mimeType = asset.mimeType || (name.endsWith('.mov') ? 'video/quicktime' : 'video/mp4');
      setVideoAsset({
        uri: asset.uri,
        name,
        mimeType,
        durationMs,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to select video');
    }
  };

  const resolvedLoc = (() => {
    if (locationSource === 'gps' && selfCoord) {
      return { latitude: selfCoord[1], longitude: selfCoord[0], placeId: null as string | null };
    }
    if (locationSource === 'map' && pickedCoords) {
      return { latitude: pickedCoords.latitude, longitude: pickedCoords.longitude, placeId: null as string | null };
    }
    if (locationSource === 'place' && selectedPlaceId) {
      const p = places.find((item) => item.id === selectedPlaceId);
      if (p) return { latitude: p.latitude, longitude: p.longitude, placeId: p.id };
    }
    return null;
  })();

  const handleSubmit = async () => {
    if (!videoAsset) {
      setError('Record or choose a video clip first.');
      return;
    }
    if (!resolvedLoc) {
      setError('Choose a location (GPS, map tap, or saved place).');
      return;
    }
    if (selectedGroupIds.length === 0) {
      setError('Select at least one group.');
      return;
    }

    setUploading(true);
    setError(null);
    try {
      await saveCachedVideoShareGroups({
        mode: isAllSelected ? 'all' : selectionMode,
        groupIds: selectedGroupIds,
      });
      const parameters: Record<string, string> = {
        latitude: String(resolvedLoc.latitude),
        longitude: String(resolvedLoc.longitude),
        durationMs: String(videoAsset.durationMs),
        groupIds: JSON.stringify(selectedGroupIds),
        recordedAt: new Date().toISOString(),
      };
      if (resolvedLoc.placeId) parameters.placeId = resolvedLoc.placeId;
      if (locationLabel.trim()) parameters.locationLabel = locationLabel.trim();
      if (caption.trim()) parameters.caption = caption.trim();

      const res = await uploadMultipartFile<{
        snippet?: LocationVideoSnippet;
        error?: string;
      }>({
        url: `${serverUrl}/api/realtime/location-videos`,
        accessToken,
        fileUri: videoAsset.uri,
        fieldName: 'video',
        mimeType: videoAsset.mimeType,
        parameters,
      });
      const body = res.body ?? {};
      if (!res.ok || !body.snippet) {
        throw new Error(body.error || `Upload failed (HTTP ${res.status})`);
      }
      setVideoAsset(null);
      setCaption('');
      setLocationLabel('');
      onCreated(body.snippet);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: ui.canvas,
          paddingTop: Math.max(topInset + 8, 44),
          paddingBottom: Math.max(bottomInset, 16),
        }}
      >
        <View style={[styles.shareHeader, { borderBottomColor: ui.border }]}>
          <Text style={{ color: ui.ink, fontSize: 17, fontFamily: APP_FONTS.bold }}>
            Share Location Video Moment
          </Text>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.doneBtn, { backgroundColor: ui.surfaceChip }]}
          >
            <Text style={{ color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold }}>Cancel</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              onPress={() => void pickVideo(true)}
              style={[styles.pickVideoBtn, { backgroundColor: ui.surface, borderColor: ui.border }]}
            >
              <Text style={{ color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold }}>
                Record Video (≤60s)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void pickVideo(false)}
              style={[styles.pickVideoBtn, { backgroundColor: ui.surface, borderColor: ui.border }]}
            >
              <Text style={{ color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold }}>
                Choose from Library
              </Text>
            </TouchableOpacity>
          </View>

          {videoAsset && (
            <View
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: ui.border,
                backgroundColor: ui.surface,
                padding: 10,
              }}
            >
              <Text numberOfLines={1} style={{ color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold }}>
                Selected: {videoAsset.name} ({Math.max(1, Math.round(videoAsset.durationMs / 1000))}s)
              </Text>
            </View>
          )}

          <Text style={[styles.sectionLabel, { color: ui.inkMuted }]}>LOCATION PIN</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              disabled={!selfCoord}
              onPress={() => setLocationSource('gps')}
              style={[
                styles.locChip,
                {
                  backgroundColor: locationSource === 'gps' ? ui.ctaBg : ui.surfaceChip,
                  opacity: selfCoord ? 1 : 0.45,
                },
              ]}
            >
              <Text style={{ color: locationSource === 'gps' ? ui.ctaText : ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold }}>
                My GPS
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setLocationSource('map');
                onStartPickOnMap();
              }}
              style={[
                styles.locChip,
                { backgroundColor: locationSource === 'map' ? ui.ctaBg : ui.surfaceChip },
              ]}
            >
              <Text style={{ color: locationSource === 'map' ? ui.ctaText : ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold }}>
                Tap Map
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={places.length === 0}
              onPress={() => {
                setLocationSource('place');
                if (!selectedPlaceId && places[0]) setSelectedPlaceId(places[0].id);
              }}
              style={[
                styles.locChip,
                {
                  backgroundColor: locationSource === 'place' ? ui.ctaBg : ui.surfaceChip,
                  opacity: places.length > 0 ? 1 : 0.45,
                },
              ]}
            >
              <Text style={{ color: locationSource === 'place' ? ui.ctaText : ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold }}>
                Place
              </Text>
            </TouchableOpacity>
          </View>

          {locationSource === 'gps' && selfCoord && (
            <Text style={{ color: ui.inkMuted, fontSize: 12 }}>
              GPS: {selfCoord[1].toFixed(5)}, {selfCoord[0].toFixed(5)}
            </Text>
          )}
          {locationSource === 'map' && (
            <Text style={{ color: ui.inkMuted, fontSize: 12 }}>
              {pickedCoords
                ? `Pinned: ${pickedCoords.latitude.toFixed(5)}, ${pickedCoords.longitude.toFixed(5)}`
                : 'Tap "Tap Map" above to choose coordinates on the map.'}
            </Text>
          )}
          {locationSource === 'place' && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {places.map((p) => {
                const active = selectedPlaceId === p.id;
                return (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() => setSelectedPlaceId(p.id)}
                    style={[
                      styles.groupChip,
                      {
                        backgroundColor: active ? ui.ctaBg : ui.surfaceChip,
                        borderColor: active ? ui.ctaBg : ui.border,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? ui.ctaText : ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold }}>
                      {p.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          <TextInput
            value={locationLabel}
            onChangeText={setLocationLabel}
            placeholder="Location label (optional)"
            placeholderTextColor={ui.placeholder}
            style={[
              styles.textInput,
              { backgroundColor: ui.surface, borderColor: ui.border, color: ui.ink },
            ]}
          />
          <TextInput
            value={caption}
            onChangeText={setCaption}
            placeholder="Caption (optional)"
            placeholderTextColor={ui.placeholder}
            style={[
              styles.textInput,
              { backgroundColor: ui.surface, borderColor: ui.border, color: ui.ink },
            ]}
          />

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={[styles.sectionLabel, { color: ui.inkMuted }]}>
              SHARE WITH GROUPS ({selectedGroupIds.length}/{shareableGroupIds.length})
            </Text>
            {shareableGroups.length > 0 && (
              <TouchableOpacity
                onPress={toggleSelectAll}
                style={[
                  styles.selectAllBtn,
                  { backgroundColor: isAllSelected ? ui.ctaBg : ui.surfaceChip },
                ]}
              >
                <Text
                  style={{
                    color: isAllSelected ? ui.ctaText : ui.ink,
                    fontSize: 11,
                    fontFamily: APP_FONTS.bold,
                  }}
                >
                  {isAllSelected ? 'All Selected ✓' : 'Select All'}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {shareableGroups.map((g) => {
              const checked = selectedGroupIds.includes(g.id);
              return (
                <TouchableOpacity
                  key={g.id}
                  onPress={() => toggleGroup(g.id)}
                  style={[
                    styles.groupChip,
                    {
                      backgroundColor: checked ? ui.ctaBg : ui.surface,
                      borderColor: checked ? ui.ctaBg : ui.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: checked ? ui.ctaText : ui.ink,
                      fontSize: 12,
                      fontFamily: APP_FONTS.semibold,
                    }}
                  >
                    {g.name} ({g.myPrivacy ?? 'EXACT'})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {error ? <Text style={{ color: '#e11d48', fontSize: 12, fontFamily: APP_FONTS.semibold }}>{error}</Text> : null}

          <TouchableOpacity
            disabled={uploading || !videoAsset || selectedGroupIds.length === 0}
            onPress={() => void handleSubmit()}
            style={[
              styles.submitBtn,
              {
                backgroundColor: ui.ctaBg,
                opacity: uploading || !videoAsset || selectedGroupIds.length === 0 ? 0.5 : 1,
              },
            ]}
          >
            {uploading && <ActivityIndicator size="small" color={ui.ctaText} />}
            <Text style={{ color: ui.ctaText, fontSize: 14, fontFamily: APP_FONTS.bold }}>
              {uploading ? 'Uploading…' : 'Share Video Moment'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(9,9,11,0.94)',
    paddingTop: 48,
    paddingBottom: 24,
    paddingHorizontal: 16,
  },
  lightboxTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  lightboxTitle: { flex: 1, color: '#ffffff', fontSize: 13, fontFamily: APP_FONTS.semibold, marginRight: 12 },
  lightboxCloseBtn: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  lightboxCloseText: { color: '#ffffff', fontSize: 12, fontFamily: APP_FONTS.bold },
  lightboxImage: { flex: 1, width: '100%' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(9,9,11,0.75)',
    justifyContent: 'center',
    padding: 16,
  },
  playerCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  playerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    gap: 8,
  },
  storyTag: {
    backgroundColor: 'rgba(16,185,129,0.18)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  storyTagText: { color: '#059669', fontSize: 10, fontFamily: APP_FONTS.bold },
  fuzzTag: {
    backgroundColor: 'rgba(245,158,11,0.18)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  fuzzTagText: { color: '#d97706', fontSize: 10, fontFamily: APP_FONTS.bold },
  deleteBtn: {
    backgroundColor: 'rgba(225,29,72,0.12)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  deleteBtnText: { color: '#e11d48', fontSize: 11, fontFamily: APP_FONTS.bold },
  doneBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  videoBox: {
    width: '100%',
    height: 300,
    backgroundColor: '#000000',
  },
  videoPlayerView: {
    width: '100%',
    height: '100%',
  },
  shareHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  pickVideoBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLabel: { fontSize: 11, fontFamily: APP_FONTS.bold, letterSpacing: 0.6 },
  locChip: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  textInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: APP_FONTS.regular,
  },
  selectAllBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  groupChip: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  submitBtn: {
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
});
