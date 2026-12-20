'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  Film,
  Loader2,
  LocateFixed,
  MapPin,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type { GroupPlace, LocationVideoSnippet, SystemRole } from '@loved-ones/shared';
import {
  apiDeleteLocationVideoSnippet,
  apiFetchMediaLimits,
  apiUploadLocationVideoSnippet,
  formatBytes,
  getLocationVideoStreamUrl,
  loadWebCachedVideoShareGroups,
  saveWebCachedVideoShareGroups,
  type GroupItem,
} from '@/lib/api';

import {
  enqueueWebOfflineMoment,
  isTransientWebMomentError,
} from '@/lib/offlineMomentQueue';

interface ShareLocationVideoModalProps {
  open: boolean;
  accessToken: string;
  groups: GroupItem[];
  activeGroupId: string | null;
  places: GroupPlace[];
  selfLocation: { latitude: number; longitude: number } | null;
  pickedCoords: { latitude: number; longitude: number } | null;
  onStartPickOnMap: () => void;
  onClose: () => void;
  onCreated: (snippet: LocationVideoSnippet) => void;
  onQueued?: (pendingCount: number) => void;
}

export function ShareLocationVideoModal({
  open,
  accessToken,
  groups,
  activeGroupId,
  places,
  selfLocation,
  pickedCoords,
  onStartPickOnMap,
  onClose,
  onCreated,
  onQueued,
}: ShareLocationVideoModalProps) {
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
  const [latInput, setLatInput] = useState('');
  const [lonInput, setLonInput] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [caption, setCaption] = useState('');

  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState<'all' | 'custom'>('all');

  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoFilename, setVideoFilename] = useState('moment.webm');
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number>(1000);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [maxVideoSnippetMb, setMaxVideoSnippetMb] = useState(35);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartedAtRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);

  const stopCameraStream = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setCameraOpen(false);
    setRecording(false);
  };

  useEffect(() => {
    if (!open) {
      stopCameraStream();
      return;
    }
    const restored = loadWebCachedVideoShareGroups(shareableGroupIds, activeGroupId);
    setSelectionMode(restored.mode);
    setSelectedGroupIds(restored.groupIds);
    setError(null);
    let cancelled = false;
    apiFetchMediaLimits(accessToken)
      .then((limits) => {
        if (!cancelled && Number.isFinite(limits.maxVideoSnippetMb) && limits.maxVideoSnippetMb > 0) {
          setMaxVideoSnippetMb(limits.maxVideoSnippetMb);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, shareableGroupIds, activeGroupId, accessToken]);

  useEffect(() => {
    if (!open) return;
    if (pickedCoords) {
      setLocationSource('map');
      setLatInput(String(pickedCoords.latitude));
      setLonInput(String(pickedCoords.longitude));
    } else if (selfLocation && !latInput && !lonInput) {
      setLocationSource('gps');
      setLatInput(String(selfLocation.latitude));
      setLonInput(String(selfLocation.longitude));
    } else if (!selfLocation && places.length > 0 && !latInput && !lonInput) {
      setLocationSource('place');
      setSelectedPlaceId(places[0]!.id);
    }
  }, [open, pickedCoords, selfLocation, places]);

  useEffect(() => {
    return () => {
      stopCameraStream();
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  if (!open) return null;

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

  const toggleGroupId = (gid: string) => {
    setSelectedGroupIds((prev) => {
      const exists = prev.includes(gid);
      const next = exists ? prev.filter((id) => id !== gid) : [...prev, gid];
      const nowAll =
        shareableGroupIds.length > 0 &&
        shareableGroupIds.every((id) => next.includes(id));
      setSelectionMode(nowAll ? 'all' : 'custom');
      return next;
    });
  };

  const setPickedVideo = (blob: Blob, name: string, knownDurationMs?: number) => {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    const url = URL.createObjectURL(blob);
    const isPhoto = blob.type.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(name);
    setVideoBlob(blob);
    setVideoFilename(name);
    setVideoPreviewUrl(url);
    if (isPhoto) {
      setDurationMs(0);
    } else if (typeof knownDurationMs === 'number' && knownDurationMs > 0) {
      setDurationMs(Math.min(60_000, Math.round(knownDurationMs)));
    } else {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          setDurationMs(Math.min(60_000, Math.max(1000, Math.round(probe.duration * 1000))));
        }
      };
      probe.src = url;
    }
  };

  const handleOpenCamera = async () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Camera recording is unavailable in this browser. Upload an MP4/MOV/WebM file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      mediaStreamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          void liveVideoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Camera permission denied');
    }
  };

  const handleStartRecording = () => {
    const stream = mediaStreamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') return;
    setError(null);
    recordChunksRef.current = [];
    const preferredTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const elapsed = Math.max(1000, Date.now() - recordStartedAtRef.current);
      const finalMime = recorder.mimeType || 'video/webm';
      const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(recordChunksRef.current, { type: finalMime });
      if (blob.size > 0) {
        setPickedVideo(blob, `moment-${Date.now()}.${ext}`, elapsed);
      }
      stopCameraStream();
    };

    mediaRecorderRef.current = recorder;
    recordStartedAtRef.current = Date.now();
    setRecordElapsedMs(0);
    setRecording(true);
    recorder.start(250);

    recordTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - recordStartedAtRef.current;
      setRecordElapsedMs(elapsed);
      if (elapsed >= 60_000) {
        recorder.stop();
      }
    }, 200);
  };

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const resolvedLocation = (() => {
    if (locationSource === 'gps' && selfLocation) {
      return {
        latitude: selfLocation.latitude,
        longitude: selfLocation.longitude,
        placeId: null as string | null,
      };
    }
    if (locationSource === 'place' && selectedPlaceId) {
      const p = places.find((item) => item.id === selectedPlaceId);
      if (p) {
        return {
          latitude: p.latitude,
          longitude: p.longitude,
          placeId: p.id,
        };
      }
    }
    const lat = Number(latInput);
    const lon = Number(lonInput);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { latitude: lat, longitude: lon, placeId: null as string | null };
    }
    return null;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!videoBlob) {
      setError('Record or select a video file first.');
      return;
    }
    if (!resolvedLocation) {
      setError('Select a valid location (GPS, map pin, or saved place).');
      return;
    }
    if (selectedGroupIds.length === 0) {
      setError('Select at least one group to share this moment with.');
      return;
    }

    setUploading(true);
    const isPhoto =
      videoBlob.type.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(videoFilename);
    const recordedAt = new Date().toISOString();
    const resolvedDuration = isPhoto ? 0 : durationMs;

    try {
      saveWebCachedVideoShareGroups({
        mode: isAllSelected ? 'all' : selectionMode,
        groupIds: selectedGroupIds,
      });
      const snippet = await apiUploadLocationVideoSnippet(accessToken, {
        file: videoBlob,
        filename: videoFilename,
        latitude: resolvedLocation.latitude,
        longitude: resolvedLocation.longitude,
        placeId: resolvedLocation.placeId,
        locationLabel: locationLabel.trim() || null,
        caption: caption.trim() || null,
        durationMs: resolvedDuration,
        recordedAt,
        groupIds: selectedGroupIds,
      });
      setVideoBlob(null);
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      setVideoPreviewUrl(null);
      setCaption('');
      setLocationLabel('');
      onCreated(snippet);
      onClose();
    } catch (err) {
      if (isTransientWebMomentError(err)) {
        try {
          const { pendingCount } = await enqueueWebOfflineMoment({
            blob: videoBlob,
            filename: videoFilename,
            mimeType: videoBlob.type || (isPhoto ? 'image/jpeg' : 'video/mp4'),
            kind: isPhoto ? 'photo' : 'video',
            durationMs: resolvedDuration,
            latitude: resolvedLocation.latitude,
            longitude: resolvedLocation.longitude,
            placeId: resolvedLocation.placeId,
            locationLabel: locationLabel.trim() || null,
            caption: caption.trim() || null,
            groupIds: selectedGroupIds,
            recordedAt,
          });
          setVideoBlob(null);
          if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
          setVideoPreviewUrl(null);
          setCaption('');
          setLocationLabel('');
          onQueued?.(pendingCount);
          onClose();
          return;
        } catch (queueErr) {
          setError(
            queueErr instanceof Error ? queueErr.message : 'Unable to save moment offline',
          );
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to upload moment');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-sm">
      <div className="lo-float-in flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            <Video className="h-4 w-4" />
            Share Location Video Moment
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Video Capture / File Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Video Clip (up to 60s · {maxVideoSnippetMb} MB)
              </span>
              {videoBlob && (
                <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                  {Math.max(1, Math.round(durationMs / 1000))}s · {formatBytes(videoBlob.size)}
                </span>
              )}
            </div>

            {cameraOpen ? (
              <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-950 p-2 dark:border-zinc-800">
                <video
                  ref={liveVideoRef}
                  muted
                  playsInline
                  className="max-h-56 w-full rounded-lg bg-black object-cover"
                />
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="font-mono text-xs text-white">
                    {recording
                      ? `REC ${Math.floor(recordElapsedMs / 1000)}s / 60s`
                      : 'Camera ready'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {!recording ? (
                      <button
                        type="button"
                        onClick={handleStartRecording}
                        className="lo-press inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Start Recording
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopRecording}
                        className="lo-press inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        Stop
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={stopCameraStream}
                      className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            ) : videoPreviewUrl ? (
              <div className="space-y-2">
                {videoBlob?.type.startsWith('image/') ||
                /\.(jpe?g|png|webp|gif)$/i.test(videoFilename) ? (
                  <img
                    src={videoPreviewUrl}
                    alt="Selected moment preview"
                    className="max-h-56 w-full rounded-xl border border-zinc-200 bg-black object-contain dark:border-zinc-800"
                  />
                ) : (
                  <video
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    className="max-h-56 w-full rounded-xl border border-zinc-200 bg-black dark:border-zinc-800"
                  />
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
                      setVideoPreviewUrl(null);
                      setVideoBlob(null);
                    }}
                    className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Replace media
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleOpenCamera()}
                  className="lo-press flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 py-5 text-xs font-semibold text-zinc-700 hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Camera className="h-5 w-5" />
                  Record Camera
                </button>
                <label className="lo-press flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 py-5 text-xs font-semibold text-zinc-700 hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-200 dark:hover:bg-zinc-800">
                  <Upload className="h-5 w-5" />
                  Choose Photo or Video
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) setPickedVideo(file, file.name);
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {/* Location Source */}
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Location Pin
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 text-[11px] font-semibold dark:bg-zinc-800">
              <button
                type="button"
                disabled={!selfLocation}
                onClick={() => setLocationSource('gps')}
                className={`rounded-md py-1.5 transition disabled:opacity-40 ${
                  locationSource === 'gps'
                    ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-300'
                }`}
              >
                <LocateFixed className="mr-1 inline h-3 w-3" />
                My GPS
              </button>
              <button
                type="button"
                onClick={() => {
                  setLocationSource('map');
                  onStartPickOnMap();
                }}
                className={`rounded-md py-1.5 transition ${
                  locationSource === 'map'
                    ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-300'
                }`}
              >
                <MapPin className="mr-1 inline h-3 w-3" />
                Pick on Map
              </button>
              <button
                type="button"
                disabled={places.length === 0}
                onClick={() => {
                  setLocationSource('place');
                  if (!selectedPlaceId && places[0]) setSelectedPlaceId(places[0].id);
                }}
                className={`rounded-md py-1.5 transition disabled:opacity-40 ${
                  locationSource === 'place'
                    ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-300'
                }`}
              >
                Saved Place
              </button>
            </div>

            {locationSource === 'gps' && selfLocation && (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-200">
                {selfLocation.latitude.toFixed(5)}, {selfLocation.longitude.toFixed(5)}
              </div>
            )}

            {locationSource === 'map' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  placeholder="Latitude"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  placeholder="Longitude"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            )}

            {locationSource === 'place' && (
              <select
                value={selectedPlaceId}
                onChange={(e) => setSelectedPlaceId(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.isPrivate ? 'Private' : p.groupName ?? 'Group'})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Caption + Optional Label */}
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              maxLength={120}
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              placeholder="Location label (optional)"
              className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <input
              type="text"
              maxLength={280}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Caption (optional)"
              className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          {/* Multi-Group Picker + Select All + Cached Last Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Share With Groups ({selectedGroupIds.length}/{shareableGroupIds.length})
              </span>
              {shareableGroups.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                    isAllSelected
                      ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  <Check className="h-3 w-3" />
                  {isAllSelected ? 'All Selected' : 'Select All'}
                </button>
              )}
            </div>

            {shareableGroups.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No non-spectator groups available for sharing.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {shareableGroups.map((g) => {
                  const checked = selectedGroupIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => toggleGroupId(g.id)}
                      className={`lo-press inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        checked
                          ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                      }`}
                    >
                      <span>{g.name}</span>
                      <span className="text-[9px] opacity-75">{g.myPrivacy}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                stopCameraStream();
                onClose();
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading || !videoBlob || selectedGroupIds.length === 0}
              className="lo-press inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-4 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {uploading ? 'Uploading…' : 'Share Moment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface LocationVideoPlayerModalProps {
  snippet: LocationVideoSnippet | null;
  groupId: string | null;
  fromStory?: boolean;
  accessToken: string;
  currentUserId: string;
  currentUserRole: SystemRole;
  onClose: () => void;
  onDeleted: (snippetId: string) => void;
}

export function LocationVideoPlayerModal({
  snippet,
  groupId,
  fromStory = false,
  accessToken,
  currentUserId,
  currentUserRole,
  onClose,
  onDeleted,
}: LocationVideoPlayerModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (!snippet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snippet, onClose]);

  if (!snippet || !groupId) return null;

  const canDelete = snippet.userId === currentUserId || currentUserRole === 'HOST_ADMIN';
  const contextText = snippet.isFuzzed
    ? '~1 km zone'
    : snippet.placeName || snippet.locationLabel || `${snippet.latitude.toFixed(4)}, ${snippet.longitude.toFixed(4)}`;

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      await apiDeleteLocationVideoSnippet(accessToken, snippet.id);
      onDeleted(snippet.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete moment');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="lo-float-in w-full max-w-xl overflow-hidden rounded-none border border-zinc-200/80 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              <span>{snippet.username}</span>
              <span className="font-mono text-[10px] font-normal text-zinc-500 dark:text-zinc-400">
                {new Date(snippet.recordedAt).toLocaleString()}
              </span>
              {fromStory && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Film className="h-2.5 w-2.5" />
                  Story Mode
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              <MapPin className="h-3 w-3 shrink-0" />
              <span className="truncate">{contextText}</span>
              {snippet.isFuzzed && (
                <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                  Fuzzed
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1">
            {canDelete && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete()}
                title="Delete moment"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
              >
                {deleting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close moment"
              className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="bg-black">
          {snippet.mimeType.startsWith('image/') ? (
            <img
              key={`${snippet.id}-${snippet.byteSize}`}
              src={`${getLocationVideoStreamUrl(groupId, snippet.id)}?v=${snippet.byteSize}`}
              alt={snippet.caption || `${snippet.username}'s moment`}
              onError={() => setError('Unable to load this photo moment in your browser.')}
              className="mx-auto max-h-[65dvh] w-full object-contain"
            />
          ) : (
            <video
              key={`${snippet.id}-${snippet.byteSize}`}
              src={`${getLocationVideoStreamUrl(groupId, snippet.id)}?v=${snippet.byteSize}`}
              controls
              autoPlay
              playsInline
              onError={() => setError('Unable to play this video clip in your browser.')}
              className="max-h-[65dvh] w-full object-contain"
            />
          )}
        </div>

        {(snippet.caption || fromStory || error) && (
          <div className="space-y-1.5 px-4 py-3 text-xs">
            {snippet.caption && (
              <p className="text-zinc-800 dark:text-zinc-100">{snippet.caption}</p>
            )}
            {fromStory && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Close this card to resume Timelapse playback.
              </p>
            )}
            {error && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface ImageLightboxModalProps {
  image: { url: string; filename: string } | null;
  onClose: () => void;
}

export function ImageLightboxModal({ image, onClose }: ImageLightboxModalProps) {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, onClose]);

  if (!image) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-zinc-950/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="mb-3 flex w-full max-w-4xl items-center justify-between text-xs text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="truncate font-medium">{image.filename}</span>
        <div className="flex items-center gap-2">
          <a
            href={image.url}
            download={image.filename}
            className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 font-semibold text-white hover:bg-white/25"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </a>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/15 p-1.5 text-white hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <img
        src={image.url}
        alt={image.filename}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82dvh] max-w-full rounded-none object-contain shadow-2xl"
      />
    </div>
  );
}
