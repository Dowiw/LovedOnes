import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions,
  type CameraMode,
  type CameraType,
} from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  Image as ImageIcon,
  MapPin,
  SwitchCamera,
  X,
} from 'lucide-react-native';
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
import {
  enqueueOfflineMoment,
  isTransientMomentUploadError,
} from '../services/offlineMomentQueue';
import type { OnboardingPalette } from '../services/onboardingTheme';
import { useSafeAreaInsets } from '../services/safeArea';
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
  const insets = useSafeAreaInsets();
  if (!visible || !uri) return null;
  return (
    <Modal visible={visible} transparent={false} statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View
        style={[
          styles.lightboxBackdrop,
          {
            paddingTop: Math.max(insets.top + 8, 24),
            paddingBottom: Math.max(insets.bottom + 8, 16),
          },
        ]}
      >
        <View style={styles.lightboxTopBar}>
          <Text numberOfLines={1} style={styles.lightboxTitle}>
            {filename || 'Photo'}
          </Text>
          <TouchableOpacity
            onPress={onClose}
            accessibilityLabel="Close photo"
            style={styles.fullscreenCloseBtn}
          >
            <X size={18} color="#fb7185" strokeWidth={2.2} />
          </TouchableOpacity>
        </View>
        <View style={styles.fullscreenStage}>
          <Image
            source={{ uri, headers: { Authorization: `Bearer ${accessToken}` } }}
            resizeMode="contain"
            style={styles.lightboxImage}
          />
        </View>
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
  const insets = useSafeAreaInsets();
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
    <Modal
      visible={Boolean(snippet)}
      transparent={false}
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.fullscreenBackdrop,
          {
            paddingTop: Math.max(insets.top + 6, 20),
            paddingBottom: Math.max(insets.bottom + 6, 12),
          },
        ]}
      >
        <View style={styles.fullscreenHeader}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.fullscreenAuthor}>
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
            <Text numberOfLines={1} style={styles.fullscreenMeta}>
              {contextText} · {new Date(snippet.recordedAt).toLocaleString()}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {canDelete && (
              <TouchableOpacity
                disabled={deleting}
                onPress={() => void handleDelete()}
                style={[styles.fullscreenDeleteBtn, deleting && { opacity: 0.5 }]}
              >
                <Text style={styles.deleteBtnText}>{deleting ? '…' : 'Delete'}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={onClose}
              accessibilityLabel="Close moment"
              style={styles.fullscreenCloseBtn}
            >
              <X size={18} color="#fb7185" strokeWidth={2.2} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.fullscreenStage}>
          {snippet.mimeType.startsWith('image/') ? (
            <Image
              source={{ uri: streamUri, headers: { Authorization: `Bearer ${accessToken}` } }}
              resizeMode="contain"
              style={styles.videoPlayerView}
            />
          ) : (
            <MobileVideoPlayerBody uri={streamUri} accessToken={accessToken} />
          )}
        </View>

        {(snippet.caption || fromStory || error) && (
          <View style={styles.fullscreenFooter}>
            {snippet.caption ? (
              <Text style={styles.fullscreenCaption}>{snippet.caption}</Text>
            ) : null}
            {fromStory ? (
              <Text style={styles.fullscreenMeta}>
                Close to resume Timelapse playback.
              </Text>
            ) : null}
            {error ? <Text style={{ color: '#fb7185', fontSize: 12 }}>{error}</Text> : null}
          </View>
        )}
      </View>
    </Modal>
  );
}

function MomentPreviewVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer({ uri }, (p) => {
    p.loop = true;
    p.play();
  });

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
    />
  );
}

interface CapturedMomentAsset {
  kind: 'photo' | 'video';
  uri: string;
  name: string;
  mimeType: string;
  durationMs: number;
}

function formatRecordingClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

const HOLD_TO_RECORD_MS = 260;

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
  onQueued,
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
  onQueued?: (pendingCount: number) => void;
}) {
  const shareableGroups = useMemo(
    () => groups.filter((g) => g.myRole !== 'SPECTATOR'),
    [groups],
  );
  const shareableGroupIds = useMemo(
    () => shareableGroups.map((g) => g.id),
    [shareableGroups],
  );

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [cameraFacing, setCameraFacing] = useState<CameraType>('back');
  const [cameraMode, setCameraMode] = useState<CameraMode>('picture');
  const [cameraReady, setCameraReady] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [capturing, setCapturing] = useState(false);

  const cameraReadyWaiterRef = useRef<(() => void) | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingActiveRef = useRef(false);
  const holdTriggeredRef = useRef(false);
  const pressReleasedBeforeStartRef = useRef(false);
  const recordStartedAtRef = useRef(0);
  const shutterScaleAnim = useRef(new Animated.Value(1)).current;

  const [locationSource, setLocationSource] = useState<'gps' | 'map' | 'place'>('gps');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string>('');
  const [locationLabel, setLocationLabel] = useState('');
  const [caption, setCaption] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState<'all' | 'custom'>('all');
  const [capturedAsset, setCapturedAsset] = useState<CapturedMomentAsset | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (recordingActiveRef.current) {
        try {
          cameraRef.current?.stopRecording();
        } catch {
          // ignore
        }
        recordingActiveRef.current = false;
      }
      setIsRecording(false);
      setRecordingSeconds(0);
      setCameraReady(false);
      return;
    }
    setError(null);
    void loadCachedVideoShareGroups(shareableGroupIds, activeGroupId).then((pref) => {
      setSelectionMode(pref.mode);
      setSelectedGroupIds(pref.groupIds);
    });
    if (cameraPermission && !cameraPermission.granted && cameraPermission.canAskAgain) {
      void requestCameraPermission();
    }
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

  const handleCameraReady = useCallback(() => {
    setCameraReady(true);
    const waiter = cameraReadyWaiterRef.current;
    if (waiter) {
      cameraReadyWaiterRef.current = null;
      waiter();
    }
  }, []);

  const waitForCameraReady = useCallback(
    (timeoutMs = 2200) =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          cameraReadyWaiterRef.current = null;
          resolve();
        };
        cameraReadyWaiterRef.current = finish;
        setTimeout(finish, timeoutMs);
      }),
    [],
  );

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

  const pickFromGallery = async () => {
    setError(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError('Media library permission denied.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        videoMaxDuration: 60,
        quality: 0.85,
      });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0]!;
      const isVideo =
        asset.type === 'video' || (asset.mimeType?.startsWith('video/') ?? false);
      if (isVideo) {
        const durationMs =
          typeof asset.duration === 'number' && asset.duration > 0
            ? Math.min(60_000, Math.round(asset.duration))
            : 1000;
        const name = asset.fileName || `moment-${Date.now()}.mp4`;
        const mimeType =
          asset.mimeType || (name.endsWith('.mov') ? 'video/quicktime' : 'video/mp4');
        setCapturedAsset({
          kind: 'video',
          uri: asset.uri,
          name,
          mimeType,
          durationMs,
        });
      } else {
        const name = asset.fileName || `moment-${Date.now()}.jpg`;
        const mimeType = asset.mimeType || 'image/jpeg';
        setCapturedAsset({
          kind: 'photo',
          uri: asset.uri,
          name,
          mimeType,
          durationMs: 0,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to select media');
    }
  };

  const takePhoto = async () => {
    if (!cameraRef.current || capturing || recordingActiveRef.current) return;
    setError(null);
    setCapturing(true);
    try {
      if (cameraMode !== 'picture') {
        setCameraReady(false);
        setCameraMode('picture');
        await waitForCameraReady(1800);
      }
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (photo?.uri) {
        setCapturedAsset({
          kind: 'photo',
          uri: photo.uri,
          name: `moment-${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          durationMs: 0,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to capture photo');
    } finally {
      setCapturing(false);
    }
  };

  const startVideoRecording = async () => {
    if (!cameraRef.current || recordingActiveRef.current) return;
    setError(null);
    if (micPermission && !micPermission.granted && micPermission.canAskAgain) {
      await requestMicPermission().catch(() => null);
    }
    if (cameraMode !== 'video') {
      setCameraReady(false);
      setCameraMode('video');
      await waitForCameraReady(2200);
    }
    if (pressReleasedBeforeStartRef.current || !cameraRef.current) {
      setCameraMode('picture');
      return;
    }

    recordingActiveRef.current = true;
    recordStartedAtRef.current = Date.now();
    setIsRecording(true);
    setRecordingSeconds(0);
    Animated.spring(shutterScaleAnim, {
      toValue: 1.22,
      friction: 6,
      tension: 160,
      useNativeDriver: true,
    }).start();

    recordTimerRef.current = setInterval(() => {
      setRecordingSeconds((Date.now() - recordStartedAtRef.current) / 1000);
    }, 150);

    try {
      const video = await cameraRef.current.recordAsync({ maxDuration: 60 });
      const elapsedMs = Math.min(
        60_000,
        Math.max(1000, Math.round(Date.now() - recordStartedAtRef.current)),
      );
      if (video?.uri) {
        const mimeType =
          video.uri.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
        setCapturedAsset({
          kind: 'video',
          uri: video.uri,
          name: `moment-${Date.now()}.${mimeType === 'video/quicktime' ? 'mov' : 'mp4'}`,
          mimeType,
          durationMs: elapsedMs,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record video');
    } finally {
      recordingActiveRef.current = false;
      setIsRecording(false);
      setRecordingSeconds(0);
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      Animated.spring(shutterScaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 160,
        useNativeDriver: true,
      }).start();
      setCameraMode('picture');
    }
  };

  const handleShutterPressIn = () => {
    if (capturing) return;
    holdTriggeredRef.current = false;
    pressReleasedBeforeStartRef.current = false;
    Animated.timing(shutterScaleAnim, {
      toValue: 0.92,
      duration: 120,
      useNativeDriver: true,
    }).start();
    holdTimerRef.current = setTimeout(() => {
      holdTriggeredRef.current = true;
      void startVideoRecording();
    }, HOLD_TO_RECORD_MS);
  };

  const handleShutterPressOut = () => {
    pressReleasedBeforeStartRef.current = true;
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (recordingActiveRef.current) {
      try {
        cameraRef.current?.stopRecording();
      } catch {
        // ignore
      }
      return;
    }
    Animated.spring(shutterScaleAnim, {
      toValue: 1,
      friction: 6,
      tension: 180,
      useNativeDriver: true,
    }).start();
    if (!holdTriggeredRef.current) {
      void takePhoto();
    }
  };

  const resolvedLoc = (() => {
    if (locationSource === 'gps' && selfCoord) {
      return {
        latitude: selfCoord[1],
        longitude: selfCoord[0],
        placeId: null as string | null,
      };
    }
    if (locationSource === 'map' && pickedCoords) {
      return {
        latitude: pickedCoords.latitude,
        longitude: pickedCoords.longitude,
        placeId: null as string | null,
      };
    }
    if (locationSource === 'place' && selectedPlaceId) {
      const p = places.find((item) => item.id === selectedPlaceId);
      if (p) return { latitude: p.latitude, longitude: p.longitude, placeId: p.id };
    }
    return null;
  })();

  const handleSubmit = async () => {
    if (!capturedAsset) {
      setError('Capture or choose a photo or video first.');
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
    const recordedAt = new Date().toISOString();
    const resolvedDuration = capturedAsset.kind === 'photo' ? 0 : capturedAsset.durationMs;
    const queueForLater = async () => {
      const { pendingCount } = await enqueueOfflineMoment({
        sourceUri: capturedAsset.uri,
        kind: capturedAsset.kind,
        mimeType: capturedAsset.mimeType,
        durationMs: resolvedDuration,
        latitude: resolvedLoc.latitude,
        longitude: resolvedLoc.longitude,
        placeId: resolvedLoc.placeId,
        locationLabel: locationLabel.trim() || null,
        caption: caption.trim() || null,
        groupIds: selectedGroupIds,
        recordedAt,
      });
      setCapturedAsset(null);
      setCaption('');
      setLocationLabel('');
      onQueued?.(pendingCount);
      onClose();
    };

    try {
      await saveCachedVideoShareGroups({
        mode: isAllSelected ? 'all' : selectionMode,
        groupIds: selectedGroupIds,
      });
      const parameters: Record<string, string> = {
        latitude: String(resolvedLoc.latitude),
        longitude: String(resolvedLoc.longitude),
        durationMs: String(resolvedDuration),
        groupIds: JSON.stringify(selectedGroupIds),
        recordedAt,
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
        fileUri: capturedAsset.uri,
        fieldName: 'video',
        mimeType: capturedAsset.mimeType,
        parameters,
      });
      const body = res.body ?? {};
      if (!res.ok || !body.snippet) {
        if (isTransientMomentUploadError(res.status)) {
          await queueForLater();
          return;
        }
        throw new Error(body.error || `Upload failed (HTTP ${res.status})`);
      }
      setCapturedAsset(null);
      setCaption('');
      setLocationLabel('');
      onCreated(body.snippet);
      onClose();
    } catch (err) {
      // Network/transport failure: persist file + metadata to SQLite for auto-retry when back online
      const msg = err instanceof Error ? err.message : 'Upload failed';
      if (
        /network|fetch|offline|timeout|connect|unreachable|socket|reset|ECONN/i.test(msg)
      ) {
        try {
          await queueForLater();
          return;
        } catch (queueErr) {
          setError(
            queueErr instanceof Error ? queueErr.message : 'Unable to save moment offline',
          );
          return;
        }
      }
      setError(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.storyRoot}>
        {capturedAsset ? (
          /* Preview & Share Overlay Stage */
          <View style={styles.storyRoot}>
            {capturedAsset.kind === 'photo' ? (
              <Image
                source={{ uri: capturedAsset.uri }}
                resizeMode="cover"
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <MomentPreviewVideo uri={capturedAsset.uri} />
            )}

            <View style={styles.storyTopScrim} pointerEvents="box-none" />
            <View
              style={[
                styles.storyTopBar,
                { paddingTop: Math.max(topInset + 8, 22) },
              ]}
              pointerEvents="box-none"
            >
              <TouchableOpacity
                onPress={() => {
                  setCapturedAsset(null);
                  setError(null);
                }}
                accessibilityLabel="Retake moment"
                style={styles.storyCircleBtn}
              >
                <X size={20} color="#fb7185" strokeWidth={2.3} />
              </TouchableOpacity>
              <View style={styles.storyBadgePill}>
                <Text style={styles.storyBadgeText}>
                  {capturedAsset.kind === 'photo'
                    ? 'Photo Moment'
                    : `${Math.max(1, Math.round(capturedAsset.durationMs / 1000))}s Video`}
                </Text>
              </View>
              <View style={{ width: 42 }} />
            </View>

            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
              style={styles.storyPreviewBottomWrap}
              pointerEvents="box-none"
            >
              <View
                style={[
                  styles.storyShareSheet,
                  { paddingBottom: Math.max(bottomInset + 10, 18) },
                ]}
              >
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    disabled={!selfCoord}
                    onPress={() => setLocationSource('gps')}
                    style={[
                      styles.storyLocChip,
                      locationSource === 'gps' && styles.storyLocChipActive,
                      !selfCoord && { opacity: 0.4 },
                    ]}
                  >
                    <MapPin
                      size={12}
                      color={locationSource === 'gps' ? '#09090b' : '#f4f4f5'}
                    />
                    <Text
                      style={[
                        styles.storyLocChipText,
                        locationSource === 'gps' && styles.storyLocChipTextActive,
                      ]}
                    >
                      GPS
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      setLocationSource('map');
                      onStartPickOnMap();
                    }}
                    style={[
                      styles.storyLocChip,
                      locationSource === 'map' && styles.storyLocChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.storyLocChipText,
                        locationSource === 'map' && styles.storyLocChipTextActive,
                      ]}
                    >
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
                      styles.storyLocChip,
                      locationSource === 'place' && styles.storyLocChipActive,
                      places.length === 0 && { opacity: 0.4 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.storyLocChipText,
                        locationSource === 'place' && styles.storyLocChipTextActive,
                      ]}
                    >
                      Place
                    </Text>
                  </TouchableOpacity>
                </View>

                {locationSource === 'place' && places.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6 }}
                  >
                    {places.map((p) => {
                      const active = selectedPlaceId === p.id;
                      return (
                        <TouchableOpacity
                          key={p.id}
                          onPress={() => setSelectedPlaceId(p.id)}
                          style={[
                            styles.storyGroupChip,
                            active && styles.storyGroupChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.storyGroupChipText,
                              active && styles.storyGroupChipTextActive,
                            ]}
                          >
                            {p.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                {locationSource === 'map' && (
                  <Text style={styles.storyMetaHint}>
                    {pickedCoords
                      ? `Pinned: ${pickedCoords.latitude.toFixed(4)}, ${pickedCoords.longitude.toFixed(4)}`
                      : 'Tap "Tap Map" to pin on the map.'}
                  </Text>
                )}

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    value={caption}
                    onChangeText={setCaption}
                    placeholder="Add a caption…"
                    placeholderTextColor="rgba(255,255,255,0.55)"
                    style={[styles.storyInput, { flex: 1.4 }]}
                  />
                  <TextInput
                    value={locationLabel}
                    onChangeText={setLocationLabel}
                    placeholder="Spot label"
                    placeholderTextColor="rgba(255,255,255,0.55)"
                    style={[styles.storyInput, { flex: 1 }]}
                  />
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, alignItems: 'center' }}
                >
                  {shareableGroups.length > 1 && (
                    <TouchableOpacity
                      onPress={toggleSelectAll}
                      style={[
                        styles.storyGroupChip,
                        isAllSelected && styles.storyGroupChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.storyGroupChipText,
                          isAllSelected && styles.storyGroupChipTextActive,
                        ]}
                      >
                        {isAllSelected ? 'All ✓' : 'All'}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {shareableGroups.map((g) => {
                    const checked = selectedGroupIds.includes(g.id);
                    return (
                      <TouchableOpacity
                        key={g.id}
                        onPress={() => toggleGroup(g.id)}
                        style={[
                          styles.storyGroupChip,
                          checked && styles.storyGroupChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.storyGroupChipText,
                            checked && styles.storyGroupChipTextActive,
                          ]}
                        >
                          {g.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {error ? (
                  <Text style={styles.storyErrorText}>{error}</Text>
                ) : null}

                <TouchableOpacity
                  disabled={uploading || selectedGroupIds.length === 0}
                  onPress={() => void handleSubmit()}
                  style={[
                    styles.storyShareBtn,
                    {
                      backgroundColor: ui.ctaBg === '#09090b' ? '#ffffff' : ui.ctaBg,
                      opacity: uploading || selectedGroupIds.length === 0 ? 0.55 : 1,
                    },
                  ]}
                >
                  {uploading && (
                    <ActivityIndicator
                      size="small"
                      color={ui.ctaBg === '#09090b' ? '#09090b' : ui.ctaText}
                    />
                  )}
                  <Text
                    style={[
                      styles.storyShareBtnText,
                      { color: ui.ctaBg === '#09090b' ? '#09090b' : ui.ctaText },
                    ]}
                  >
                    {uploading ? 'Sharing…' : 'Share Moment'}
                  </Text>
                </TouchableOpacity>
              </View>
            </KeyboardAvoidingView>
          </View>
        ) : (
          /* Instagram Stories-style Full-Screen Live Camera Stage */
          <View style={styles.storyRoot}>
            {cameraPermission?.granted ? (
              <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing={cameraFacing}
                mode={cameraMode}
                onCameraReady={handleCameraReady}
              />
            ) : (
              <View style={styles.storyPermissionBox}>
                <Text style={styles.storyPermissionTitle}>Camera Access Needed</Text>
                <Text style={styles.storyPermissionSub}>
                  Allow camera access to snap photos or hold to record video moments, or choose one from your gallery below.
                </Text>
                <TouchableOpacity
                  onPress={() => void requestCameraPermission()}
                  style={styles.storyPermissionBtn}
                >
                  <Text style={styles.storyPermissionBtnText}>Enable Camera</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Top Bar */}
            <View
              style={[
                styles.storyTopBar,
                { paddingTop: Math.max(topInset + 8, 22) },
              ]}
              pointerEvents="box-none"
            >
              <TouchableOpacity
                onPress={onClose}
                accessibilityLabel="Close camera"
                style={styles.storyCircleBtn}
              >
                <X size={20} color="#fb7185" strokeWidth={2.3} />
              </TouchableOpacity>

              {isRecording ? (
                <View style={styles.storyRecTimerPill}>
                  <View style={styles.storyRecDot} />
                  <Text style={styles.storyRecTimerText}>
                    {formatRecordingClock(recordingSeconds)} / 1:00
                  </Text>
                </View>
              ) : (
                <View style={styles.storyModeSwitch}>
                  {(['picture', 'video'] as const).map((m) => {
                    const active = cameraMode === m;
                    return (
                      <TouchableOpacity
                        key={m}
                        onPress={() => {
                          if (cameraMode !== m) {
                            setCameraReady(false);
                            setCameraMode(m);
                          }
                        }}
                        style={[
                          styles.storyModePill,
                          active && styles.storyModePillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.storyModePillText,
                            active && styles.storyModePillTextActive,
                          ]}
                        >
                          {m === 'picture' ? 'Photo' : 'Video'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <View style={{ width: 42 }} />
            </View>

            {/* Bottom Stories Camera Controls */}
            <View
              style={[
                styles.storyBottomBar,
                { paddingBottom: Math.max(bottomInset + 16, 26) },
              ]}
              pointerEvents="box-none"
            >
              {error ? <Text style={styles.storyErrorText}>{error}</Text> : null}

              <View style={styles.storyControlsRow}>
                {/* Bottom-Left: Gallery Picker (pre-captured photo or video) */}
                <TouchableOpacity
                  onPress={() => void pickFromGallery()}
                  accessibilityLabel="Attach photo or video from gallery"
                  style={styles.storyGalleryBtn}
                >
                  <ImageIcon size={22} color="#ffffff" strokeWidth={2} />
                </TouchableOpacity>

                {/* Bottom-Center: Tap for Photo, Long-Press for Video Shutter */}
                <Pressable
                  onPressIn={handleShutterPressIn}
                  onPressOut={handleShutterPressOut}
                  accessibilityRole="button"
                  accessibilityLabel="Tap to take photo, hold to record video"
                >
                  <Animated.View
                    style={[
                      styles.storyShutterOuter,
                      isRecording && styles.storyShutterOuterRec,
                      { transform: [{ scale: shutterScaleAnim }] },
                    ]}
                  >
                    <View
                      style={[
                        styles.storyShutterInner,
                        isRecording && styles.storyShutterInnerRec,
                      ]}
                    />
                  </Animated.View>
                </Pressable>

                {/* Bottom-Right: Flip Camera (back ↔ front) */}
                <TouchableOpacity
                  onPress={() =>
                    setCameraFacing((prev) => (prev === 'back' ? 'front' : 'back'))
                  }
                  accessibilityLabel="Switch camera between back and front"
                  style={styles.storyCircleBtn}
                >
                  <SwitchCamera size={22} color="#ffffff" strokeWidth={2} />
                </TouchableOpacity>
              </View>

              <Text style={styles.storyShutterHint}>
                {isRecording
                  ? 'Release to stop recording'
                  : !cameraReady && cameraPermission?.granted
                    ? 'Preparing camera…'
                    : 'Tap photo · Hold video'}
              </Text>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  lightboxTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 12,
  },
  lightboxTitle: {
    flex: 1,
    color: '#fafafa',
    fontSize: 13,
    fontFamily: APP_FONTS.semibold,
  },
  lightboxImage: {
    width: '100%',
    height: '100%',
  },
  fullscreenBackdrop: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  fullscreenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 10,
  },
  fullscreenAuthor: {
    color: '#fafafa',
    fontSize: 14,
    fontFamily: APP_FONTS.bold,
  },
  fullscreenMeta: {
    color: 'rgba(244, 244, 245, 0.7)',
    fontSize: 11,
    marginTop: 2,
    fontFamily: APP_FONTS.regular,
  },
  fullscreenDeleteBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.18)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  fullscreenCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(244, 63, 94, 0.18)',
  },
  fullscreenStage: {
    flex: 1,
    width: '100%',
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenFooter: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 4,
  },
  fullscreenCaption: {
    color: '#fafafa',
    fontSize: 13,
    lineHeight: 19,
    fontFamily: APP_FONTS.regular,
  },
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
  storyRoot: {
    flex: 1,
    backgroundColor: '#000000',
  },
  storyTopScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 110,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  storyTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    zIndex: 10,
  },
  storyCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 999,
    backgroundColor: 'rgba(9,9,11,0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyBadgePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(9,9,11,0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  storyBadgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  storyModeSwitch: {
    flexDirection: 'row',
    borderRadius: 999,
    backgroundColor: 'rgba(9,9,11,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    padding: 3,
    gap: 2,
  },
  storyModePill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  storyModePillActive: {
    backgroundColor: '#ffffff',
  },
  storyModePillText: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  storyModePillTextActive: {
    color: '#09090b',
  },
  storyRecTimerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(225,29,72,0.88)',
  },
  storyRecDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  storyRecTimerText: {
    color: '#ffffff',
    fontSize: 12,
    fontFamily: APP_FONTS.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
  storyBottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 12,
    zIndex: 10,
  },
  storyControlsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  storyGalleryBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    backgroundColor: 'rgba(9,9,11,0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyShutterOuter: {
    width: 78,
    height: 78,
    borderRadius: 999,
    borderWidth: 4,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  storyShutterOuterRec: {
    borderColor: '#f43f5e',
    backgroundColor: 'rgba(244,63,94,0.22)',
  },
  storyShutterInner: {
    width: 60,
    height: 60,
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  storyShutterInnerRec: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#f43f5e',
  },
  storyShutterHint: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 12,
    fontFamily: APP_FONTS.medium,
  },
  storyPermissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  storyPermissionTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontFamily: APP_FONTS.bold,
    textAlign: 'center',
  },
  storyPermissionSub: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13,
    fontFamily: APP_FONTS.regular,
    textAlign: 'center',
    lineHeight: 19,
  },
  storyPermissionBtn: {
    marginTop: 4,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    paddingHorizontal: 20,
    paddingVertical: 11,
  },
  storyPermissionBtnText: {
    color: '#09090b',
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
  },
  storyPreviewBottomWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  storyShareSheet: {
    backgroundColor: 'rgba(9,9,11,0.78)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 10,
  },
  storyLocChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    paddingVertical: 7,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  storyLocChipActive: {
    backgroundColor: '#ffffff',
  },
  storyLocChipText: {
    color: '#f4f4f5',
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  storyLocChipTextActive: {
    color: '#09090b',
  },
  storyMetaHint: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 11,
    fontFamily: APP_FONTS.mono,
  },
  storyInput: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#ffffff',
    fontSize: 13,
    fontFamily: APP_FONTS.regular,
  },
  storyGroupChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  storyGroupChipActive: {
    backgroundColor: '#ffffff',
    borderColor: '#ffffff',
  },
  storyGroupChipText: {
    color: '#f4f4f5',
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  storyGroupChipTextActive: {
    color: '#09090b',
  },
  storyErrorText: {
    color: '#fda4af',
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
    textAlign: 'center',
  },
  storyShareBtn: {
    borderRadius: 999,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  storyShareBtnText: {
    fontSize: 14,
    fontFamily: APP_FONTS.bold,
  },
});
