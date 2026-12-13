'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { io, Socket } from 'socket.io-client';
import {
  Activity,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudDownload,
  Compass,
  Copy,
  Download,
  EyeOff,
  FileText,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  LocateFixed,
  LogOut,
  MapPin,
  Maximize2,
  Menu,
  MessageSquare,
  Mic,
  Minus,
  Monitor,
  Moon,
  Navigation,
  Palette,
  PanelRight,
  Paperclip,
  Play,
  Plus,
  QrCode,
  Radio,
  Route,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Square,
  Sun,
  Trash2,
  Users,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_FEATURE_POLICIES,
  DEFAULT_SOUND_PREFERENCES,
  GroupSnapshotCache,
  UISFX_ATTRIBUTION,
  buildExternalMapsUrls,
  formatCountdownRemaining,
  haversineMeters,
  isPointCoveredByRegions,
  isSafeAvatarUrl,
  isSafeLoginBackgroundUrl,
  mergeChatReadCursor,
  resolveMemberPresenceStatus,
  resolveFallbackTrailColor,
  resolveInterfaceThemeTokens,
  resolveMessageDeliveryStatus,
  withMinDelay,
  type AppVersionInfo,
  type ChatMessage,
  type ClientChatMessage,
  type FeaturePolicies,
  type GroupChatReadCursor,
  type GroupPlace,
  type LocationBroadcast,
  type LocationRequestItem,
  type LocationShareLinkItem,
  type LocationVideoSnippet,
  type MapDownloadJob,
  type MapRegion,
  type MatchedUserTrail,
  type MemberPresenceUpdate,
  type MessageAttachment,
  type PlaceTransitionEvent,
  type PrivacyMode,
  type PublicLoginConfig,
  type RegistrationRequestItem,
  type SoundEventId,
  type SoundLibraryStatus,
  type SoundPreferences,
  type SoundSlotId,
  type TileDownloadRequestItem,
  type TimelapseFrame,
  type TrailDisplayMode,
  type TrailsResponseMeta,
  type TrailTripSummary,
} from '@loved-ones/shared';
import { AccountSettingsModal } from '@/components/AccountSettingsModal';
import { BrandMark } from '@/components/BrandMark';
import {
  CustomizeAppearanceModal,
  type CustomizeAppearanceTab,
} from '@/components/CustomizeAppearanceModal';
import { LoadingInlineBadge, LoadingListSkeleton } from '@/components/LoadingSkeletons';
import { useUserCustomization } from '@/lib/customization';
import { createGeoWarmupGate } from '@/lib/geoWarmup';
import {
  MapCanvas,
  type MapLabelLanguage,
  type MapProjectionMode,
} from '@/components/MapCanvas';
import { QrJoinModal } from '@/components/QrJoinModal';
import { SoundsVolumeModal } from '@/components/SoundsVolumeModal';
import {
  ImageLightboxModal,
  LocationVideoPlayerModal,
  ShareLocationVideoModal,
} from '@/components/LocationVideoModals';
import {
  TrailsTimelapseOverlay,
  type TrailsTimeRangeState,
} from '@/components/TrailsTimelapseOverlay';
import {
  ACCOUNT_REMOVED_DEFAULT_MESSAGE,
  ACCOUNT_REMOVED_EVENT,
  apiClearMediaSession,
  apiCreateGroup,
  apiCreatePlace,
  apiCreateLocationRequest,
  apiCreateRegistrationRequest,
  apiCreateShareLink,
  apiCreateTrackerToken,
  apiDeletePlace,
  apiEnsureMediaSession,
  apiFetchAccessiblePlaces,
  apiFetchAppVersion,
  apiFetchFeaturePolicies,
  apiFetchForgotPasswordStatus,
  apiFetchGroupChatWithReceipts,
  apiFetchGroupLocationVideos,
  apiFetchGroupLocations,
  apiFetchGroups,
  apiFetchGroupTrails,
  apiFetchLocationRequests,
  apiFetchMapJobs,
  apiFetchMapRegions,
  apiFetchMyMapDownloadRequest,
  apiFetchPublicConfig,
  apiFetchRegistrationRequestStatus,
  apiGetMe,
  apiGetTrackerTokenStatus,
  apiJoinInvite,
  apiListShareLinks,
  apiLogin,
  apiMarkGroupChatRead,
  apiRegister,
  apiRequestMapDownload,
  apiRequestPasswordReset,
  apiResetPasswordWithCode,
  apiRespondLocationRequest,
  apiRevokeShareLink,
  apiRevokeTrackerToken,
  apiSendChatMessage,
  apiSendLocationBatch,
  apiTestWebPush,
  apiUpdatePrivacy,
  apiUploadChatAttachment,
  formatBytes,
  getChatAttachmentUrl,
  getServiceBaseUrls,
  GroupItem,
  InvitePreview,
  loadSession,
  saveSession,
  SESSION_UPDATED_EVENT,
  StoredSession,
  TrackerTokenResponse,
  triggerAccountRemovedNotification,
} from '@/lib/api';
import { sharedAudioEngine } from '@/lib/audioEngine';
import { showSystemNotification } from '@/lib/notifications';
import {
  clearAllCustomSoundClips,
  listCustomSoundClips,
  readStoredSoundPreferences,
  type StoredCustomSoundClip,
  writeStoredSoundPreferences,
} from '@/lib/soundStorage';
import {
  type BeforeInstallPromptEvent,
  getExistingPushSubscription,
  isIosSafariNeedingInstall,
  isWebPushSupported,
  registerServiceWorker,
  subscribeToWebPush,
  unsubscribeFromWebPush,
} from '@/lib/pwaPush';
import {
  MAP_THEME_STORAGE_KEY,
  type MapThemePreference,
  parseMapThemePreference,
  persistThemePreference,
  readStoredThemePreference,
  resolveMapTheme,
  THEME_CHANGE_EVENT,
} from '@/lib/mapTheme';
import { readSavedMapViewport, writeSavedMapViewport } from '@/lib/mapViewport';

type InspectorTab = 'people' | 'chat' | 'places' | 'requests';

interface AlertToastItem {
  id: string;
  title: string;
  subtitle?: string;
  body: string;
  avatarUrl?: string | null;
  tab: InspectorTab;
}

const DEFAULT_SOUND_LIBRARY_STATUS: SoundLibraryStatus = {
  status: 'not_downloaded',
  enabled: false,
  downloaded: false,
  packs: [],
  totalBytes: 0,
  fileCount: 0,
  downloadedAt: null,
  progressPct: 0,
  error: null,
  version: null,
};
type MapViewMode = 'live' | 'trails' | 'places';
const WEB_APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.1.0';

function CompassNorthNeedle({ bearingDeg, className = 'h-4 w-4' }: { bearingDeg: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      style={{ transform: `rotate(${-bearingDeg}deg)`, transition: 'transform 120ms linear' }}
    >
      <polygon points="12,2.5 16,12 12,10.5 8,12" fill="#ef4444" />
      <polygon points="12,21.5 16,12 12,13.5 8,12" fill="currentColor" opacity="0.45" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    </svg>
  );
}

function formatAudioTimer(durationMs?: number | null): string {
  const totalSec =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? Math.max(1, Math.round(durationMs / 1000))
      : 0;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function HomePage() {
  const [session, setSession] = useState<StoredSession | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [removedToast, setRemovedToast] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [publicConfig, setPublicConfig] = useState<PublicLoginConfig | null>(null);
  const [pendingRequest, setPendingRequest] = useState<RegistrationRequestItem | null>(null);
  const [pendingNowMs, setPendingNowMs] = useState<number>(() => Date.now());

  const [forgotMode, setForgotMode] = useState(false);
  const [forgotStep, setForgotStep] = useState<'request' | 'reset'>('request');
  const [emailRecoveryAvailable, setEmailRecoveryAvailable] = useState<boolean | null>(null);
  const [checkingForgotStatus, setCheckingForgotStatus] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');

  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>('');
  const [newGroupName, setNewGroupName] = useState('');
  const [showNewGroupForm, setShowNewGroupForm] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [locations, setLocations] = useState<LocationBroadcast[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [trails, setTrails] = useState<LocationBroadcast[]>([]);
  const [matchedTrails, setMatchedTrails] = useState<MatchedUserTrail[]>([]);
  const [trailsMeta, setTrailsMeta] = useState<TrailsResponseMeta | null>(null);
  const [trailsLoading, setTrailsLoading] = useState(false);
  const [trailDisplayMode, setTrailDisplayMode] = useState<TrailDisplayMode>('roads');
  const [colorTrailsByActivity, setColorTrailsByActivity] = useState(true);
  const [trailTimeRange, setTrailTimeRange] = useState<TrailsTimeRangeState>(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      preset: '24h',
      customMode: 'day',
      customDay: today,
      customFrom: today,
      customTo: today,
    };
  });
  const [trailSelectedMemberId, setTrailSelectedMemberId] = useState<string | null>(null);
  const [focusedTrip, setFocusedTrip] = useState<TrailTripSummary | null>(null);
  const [focusedTripNonce, setFocusedTripNonce] = useState(0);
  const [fitTrailsNonce, setFitTrailsNonce] = useState(0);
  const [timelapseFrame, setTimelapseFrame] = useState<TimelapseFrame | null>(null);
  const [timelapseFocusMode, setTimelapseFocusMode] = useState(false);
  const [timelapseFollowUserId, setTimelapseFollowUserId] = useState<string | null>(null);
  const [closeTrailPopoversNonce, setCloseTrailPopoversNonce] = useState(0);

  const [webVersionInfo, setWebVersionInfo] = useState<AppVersionInfo | null>(null);
  const [dismissedWebUpdateVersion, setDismissedWebUpdateVersion] = useState<string | null>(null);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('live');

  const isTimelapseFocus = mapViewMode === 'trails' && timelapseFocusMode;
  const focusFadeClass = isTimelapseFocus
    ? 'opacity-0 scale-[0.98] pointer-events-none [&_*]:!pointer-events-none'
    : '';
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ClientChatMessage[]>([]);
  const [readCursors, setReadCursors] = useState<GroupChatReadCursor[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const lastMarkedReadRef = useRef<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<MessageAttachment[]>([]);
  const [uploadingAttachmentCount, setUploadingAttachmentCount] = useState(0);
  const [chatAttachmentError, setChatAttachmentError] = useState<string | null>(null);
  const [chatDragOver, setChatDragOver] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceRecordMs, setVoiceRecordMs] = useState(0);
  const [voiceLevels, setVoiceLevels] = useState<number[]>(() => Array(12).fill(0.08));
  const [lightboxImage, setLightboxImage] = useState<{ url: string; filename: string } | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStartedAtRef = useRef<number>(0);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceCancelOnStopRef = useRef<boolean>(false);
  const voiceAudioCtxRef = useRef<AudioContext | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceRafRef = useRef<number | null>(null);

  const [locationVideos, setLocationVideos] = useState<LocationVideoSnippet[]>([]);
  const [trailsMoments, setTrailsMoments] = useState<LocationVideoSnippet[]>([]);
  const [activeMomentSnippet, setActiveMomentSnippet] = useState<LocationVideoSnippet | null>(null);
  const [storyMode, setStoryMode] = useState(false);
  const [activeVideoModal, setActiveVideoModal] = useState<{
    snippet: LocationVideoSnippet;
    groupId: string;
    fromStory?: boolean;
  } | null>(null);
  const [shareVideoOpen, setShareVideoOpen] = useState(false);
  const [pickingVideoCoords, setPickingVideoCoords] = useState(false);
  const [pickedVideoCoords, setPickedVideoCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);

  const trailMemberOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const loc of locations) {
      byId.set(loc.userId, loc.username);
    }
    for (const pt of trails) {
      if (!byId.has(pt.userId)) byId.set(pt.userId, pt.username);
    }
    return Array.from(byId.entries())
      .map(([userId, username]) => ({ userId, username }))
      .sort((a, b) => a.username.localeCompare(b.username));
  }, [locations, trails]);

  const [geoSharing, setGeoSharing] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [selfLocation, setSelfLocation] = useState<{
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    recordedAt: string;
  } | null>(null);
  const [focusCoords, setFocusCoords] = useState<{
    latitude: number;
    longitude: number;
    zoom?: number;
    nonce: number;
  } | null>(null);
  const geoAutoZoomedRef = useRef(false);
  const watchIdRef = useRef<number | null>(null);
  const socketRef = useRef<Socket | null>(null);

  const [trackerOpen, setTrackerOpen] = useState(false);
  const [trackerDays, setTrackerDays] = useState<number>(30);
  const [trackerActive, setTrackerActive] = useState(false);
  const [trackerTtlSeconds, setTrackerTtlSeconds] = useState(0);
  const [trackerIssued, setTrackerIssued] = useState<TrackerTokenResponse | null>(null);
  const [trackerLoading, setTrackerLoading] = useState(false);
  const [trackerFeedback, setTrackerFeedback] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [shareLinksOpen, setShareLinksOpen] = useState(false);
  const [shareDurationMinutes, setShareDurationMinutes] = useState<number>(60);
  const [shareLabelInput, setShareLabelInput] = useState('');
  const [shareAllowMutual, setShareAllowMutual] = useState(true);
  const [shareLinks, setShareLinks] = useState<LocationShareLinkItem[]>([]);
  const [shareLinksLoading, setShareLinksLoading] = useState(false);
  const [shareLinksLoaded, setShareLinksLoaded] = useState(false);
  const [shareLinkBusy, setShareLinkBusy] = useState(false);
  const [shareLinkError, setShareLinkError] = useState<string | null>(null);

  const [privacySavingMode, setPrivacySavingMode] = useState<PrivacyMode | null>(null);
  const [privacyFeedback, setPrivacyFeedback] = useState<PrivacyMode | null>(null);
  const [sendingTestPing, setSendingTestPing] = useState(false);

  const [locationRequests, setLocationRequests] = useState<LocationRequestItem[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [myPrivacyOverrideUntil, setMyPrivacyOverrideUntil] = useState<string | null>(null);
  const [checkinTargetUserId, setCheckinTargetUserId] = useState<string>('');
  const [checkinDuration, setCheckinDuration] = useState<number>(15);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkinRespondingId, setCheckinRespondingId] = useState<string | null>(null);
  const [checkinFeedback, setCheckinFeedback] = useState<string | null>(null);
  const [checkinError, setCheckinError] = useState<string | null>(null);

  const [places, setPlaces] = useState<GroupPlace[]>([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [placeTransitions, setPlaceTransitions] = useState<PlaceTransitionEvent[]>([]);
  const groupCacheRef = useRef(
    new GroupSnapshotCache<{
      locations?: LocationBroadcast[];
      messages?: ClientChatMessage[];
      readCursors?: GroupChatReadCursor[];
      places?: GroupPlace[];
      placeTransitions?: PlaceTransitionEvent[];
      locationRequests?: LocationRequestItem[];
      myPrivacyOverrideUntil?: string | null;
    }>(),
  );
  const [placeName, setPlaceName] = useState('');
  const [placeLat, setPlaceLat] = useState('');
  const [placeLon, setPlaceLon] = useState('');
  const [placeRadius, setPlaceRadius] = useState<number>(150);
  const [placeScopeGroupId, setPlaceScopeGroupId] = useState<string>('private');
  const [placeBusy, setPlaceBusy] = useState(false);
  const [deletingPlaceId, setDeletingPlaceId] = useState<string | null>(null);
  const [placeFeedback, setPlaceFeedback] = useState<string | null>(null);
  const [placeError, setPlaceError] = useState<string | null>(null);

  const [groupPopoverOpen, setGroupPopoverOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('people');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatToast, setChatToast] = useState<AlertToastItem | null>(null);
  const [chatAlertsEnabled, setChatAlertsEnabled] = useState(true);
  const [soundsOpen, setSoundsOpen] = useState(false);
  const [soundPrefs, setSoundPrefs] = useState<SoundPreferences>(DEFAULT_SOUND_PREFERENCES);
  const [customSoundClips, setCustomSoundClips] = useState<
    Partial<Record<SoundSlotId, StoredCustomSoundClip>>
  >({});
  const [soundLibraryStatus, setSoundLibraryStatus] = useState<SoundLibraryStatus>(
    DEFAULT_SOUND_LIBRARY_STATUS,
  );
  const [browserNotifyPermission, setBrowserNotifyPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');
  const [pushSupported, setPushSupported] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState(false);
  const [needsIosInstallForPush, setNeedsIosInstallForPush] = useState(false);
  const [labelLanguage, setLabelLanguage] = useState<MapLabelLanguage>('en');
  const [mapThemePreference, setMapThemePreference] = useState<MapThemePreference>('system');
  const [systemPrefersDark, setSystemPrefersDark] = useState(false);
  const [mapProjection, setMapProjection] = useState<MapProjectionMode>('globe');
  const [globeSupported, setGlobeSupported] = useState(true);
  const [showTerminator, setShowTerminator] = useState(true);
  const [mapBearing, setMapBearing] = useState(0);
  const [zoomAction, setZoomAction] = useState<{ delta: 1 | -1; nonce: number } | null>(null);
  const [resetNorthNonce, setResetNorthNonce] = useState(0);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [desktopMapOptionsOpen, setDesktopMapOptionsOpen] = useState(false);
  const [mapRegions, setMapRegions] = useState<MapRegion[]>([]);
  const [mapRegionsLoaded, setMapRegionsLoaded] = useState(false);
  const [regionsRevision, setRegionsRevision] = useState(0);
  const [allowMemberMapDownloads, setAllowMemberMapDownloads] = useState(true);
  const [featurePolicies, setFeaturePolicies] = useState<FeaturePolicies>(DEFAULT_FEATURE_POLICIES);
  const [myTileDownloadRequest, setMyTileDownloadRequest] = useState<{
    hasRequested: boolean;
    request: TileDownloadRequestItem | null;
  }>({ hasRequested: false, request: null });
  const [mapDownloadNotice, setMapDownloadNotice] = useState<string | null>(null);
  const [mapJobs, setMapJobs] = useState<MapDownloadJob[]>([]);
  const [mapDownloadBusy, setMapDownloadBusy] = useState(false);
  const [mapDownloadError, setMapDownloadError] = useState<string | null>(null);
  const [dismissedUncoveredKey, setDismissedUncoveredKey] = useState<string | null>(null);
  const [offlineMapsOpen, setOfflineMapsOpen] = useState(false);
  const [mapViewport, setMapViewport] = useState<{
    latitude: number;
    longitude: number;
    zoom: number;
    bearing?: number;
  } | null>(null);
  const [fitAllNonce, setFitAllNonce] = useState(0);
  const mapViewportRef = useRef<{
    latitude: number;
    longitude: number;
    zoom: number;
    bearing?: number;
  } | null>(null);
  mapViewportRef.current = mapViewport;
  const viewportSaveTimerRef = useRef<number | null>(null);
  const selectedUserIdRef = useRef<string | null>(selectedUserId);
  selectedUserIdRef.current = selectedUserId;
  const activeGroupIdRef = useRef<string>(activeGroupId);
  activeGroupIdRef.current = activeGroupId;
  const initialMapViewport = useMemo(
    () => readSavedMapViewport(session?.user.id),
    [session?.user.id],
  );
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [customizeTab, setCustomizeTab] = useState<CustomizeAppearanceTab>('interface');

  const leftDockRef = useRef<HTMLDivElement | null>(null);
  const mobileControlsRef = useRef<HTMLDivElement | null>(null);
  const desktopControlsRef = useRef<HTMLDivElement | null>(null);
  const rightOpenRef = useRef(rightOpen);
  rightOpenRef.current = rightOpen;
  const inspectorTabRef = useRef(inspectorTab);
  inspectorTabRef.current = inspectorTab;
  const chatAlertsEnabledRef = useRef(chatAlertsEnabled);
  chatAlertsEnabledRef.current = chatAlertsEnabled;
  const soundPrefsRef = useRef(soundPrefs);
  soundPrefsRef.current = soundPrefs;
  const customSoundClipsRef = useRef(customSoundClips);
  customSoundClipsRef.current = customSoundClips;
  const soundLibraryRef = useRef(soundLibraryStatus);
  soundLibraryRef.current = soundLibraryStatus;
  const sessionTokenRef = useRef<string | null>(session?.accessToken ?? null);
  sessionTokenRef.current = session?.accessToken ?? null;
  const chatToastTimerRef = useRef<number | null>(null);
  const notifiedMessageIdsRef = useRef<Set<string>>(new Set());
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const [preAuthInvite, setPreAuthInvite] = useState<InvitePreview | null>(null);
  const [preAuthQrOpen, setPreAuthQrOpen] = useState(false);
  const [joinQrOpen, setJoinQrOpen] = useState(false);
  const [joinQrOnboardingPrompt, setJoinQrOnboardingPrompt] = useState(false);
  const [invitePromptDismissed, setInvitePromptDismissed] = useState(false);
  const [groupsLoaded, setGroupsLoaded] = useState(false);

  useEffect(() => {
    const initialSession = loadSession();
    sessionRef.current = initialSession;
    setSession(initialSession);
    setSessionChecked(true);
    try {
      const savedLang = window.localStorage.getItem('lovedones_map_lang_v1');
      if (savedLang === 'en' || savedLang === 'local') {
        setLabelLanguage(savedLang);
      }
      const savedTheme = readStoredThemePreference();
      setMapThemePreference(savedTheme);
      const savedProjection = window.localStorage.getItem('lovedones_map_projection_v1');
      if (savedProjection === 'globe' || savedProjection === 'mercator') {
        setMapProjection(savedProjection);
      }
      const savedTerminator = window.localStorage.getItem('lovedones_map_terminator_v1');
      if (savedTerminator === 'off') {
        setShowTerminator(false);
      }
      const savedAlerts = window.localStorage.getItem('lovedones_chat_alerts_v1');
      if (savedAlerts === 'off') {
        setChatAlertsEnabled(false);
      }
    } catch {
      // ignore storage failures
    }

    if (typeof window !== 'undefined' && 'Notification' in window) {
      setBrowserNotifyPermission(Notification.permission);
    }

    const standalone =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    setIsStandalonePwa(standalone);
    setNeedsIosInstallForPush(isIosSafariNeedingInstall(navigator.userAgent, standalone));
    setPushSupported(isWebPushSupported());

    void registerServiceWorker().then(async () => {
      const existing = await getExistingPushSubscription();
      setPushSubscribed(Boolean(existing));
    });

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setIsStandalonePwa(true);
      setNeedsIosInstallForPush(false);
    };
    const onServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; groupId?: string; tab?: InspectorTab }
        | undefined;
      if (data?.type !== 'LO_OPEN_NOTIFICATION') return;
      if (data.groupId) {
        setActiveGroupId(data.groupId);
      }
      if (
        data.tab === 'people' ||
        data.tab === 'chat' ||
        data.tab === 'places' ||
        data.tab === 'requests'
      ) {
        setRightOpen(true);
        setInspectorTab(data.tab);
        if (data.tab === 'chat') {
          setUnreadChatCount(0);
          setChatToast(null);
        }
      }
    };

    const darkMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (darkMedia) {
      setSystemPrefersDark(darkMedia.matches);
    }
    const onColorSchemeChange = (e: MediaQueryListEvent) => {
      setSystemPrefersDark(e.matches);
    };
    darkMedia?.addEventListener?.('change', onColorSchemeChange);

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    navigator.serviceWorker?.addEventListener('message', onServiceWorkerMessage);

    const onSessionSync = (event: Event) => {
      const custom = event as CustomEvent<StoredSession | null>;
      const next = custom.detail ?? null;
      if (!next && sessionRef.current) {
        setAccountSettingsOpen(false);
        setAuthError('Session expired — please sign in again.');
      }
      sessionRef.current = next;
      setSession(next);
    };
    const onAccountRemoved = (ev: Event) => {
      const reason =
        ev instanceof CustomEvent && typeof ev.detail === 'string' && ev.detail
          ? ev.detail
          : ACCOUNT_REMOVED_DEFAULT_MESSAGE;
      setRemovedToast(reason);
      setAuthError(null);
      handleSignOut();
    };
    const params = new URLSearchParams(window.location.search);
    const initialGroupId = params.get('groupId');
    const initialTab = params.get('tab');
    let searchChanged = false;
    if (params.get('removed') === '1') {
      setRemovedToast(ACCOUNT_REMOVED_DEFAULT_MESSAGE);
      params.delete('removed');
      searchChanged = true;
    }
    if (initialGroupId) {
      setActiveGroupId(initialGroupId);
      params.delete('groupId');
      searchChanged = true;
    }
    if (
      initialTab === 'people' ||
      initialTab === 'chat' ||
      initialTab === 'places' ||
      initialTab === 'requests'
    ) {
      setRightOpen(true);
      setInspectorTab(initialTab);
      params.delete('tab');
      searchChanged = true;
    }
    if (searchChanged) {
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname,
      );
    }
    window.addEventListener(SESSION_UPDATED_EVENT, onSessionSync);
    window.addEventListener(ACCOUNT_REMOVED_EVENT, onAccountRemoved);
    return () => {
      window.removeEventListener(SESSION_UPDATED_EVENT, onSessionSync);
      window.removeEventListener(ACCOUNT_REMOVED_EVENT, onAccountRemoved);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      darkMedia?.removeEventListener?.('change', onColorSchemeChange);
      navigator.serviceWorker?.removeEventListener('message', onServiceWorkerMessage);
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
      }
    };
  }, []);

  function handleChangeLabelLanguage(lang: MapLabelLanguage) {
    setLabelLanguage(lang);
    try {
      window.localStorage.setItem('lovedones_map_lang_v1', lang);
    } catch {
      // ignore storage failures
    }
  }

  function handleChangeMapTheme(pref: MapThemePreference) {
    setMapThemePreference(pref);
    persistThemePreference(pref);
  }

  function handleChangeMapProjection(next: MapProjectionMode) {
    if (next === 'globe' && !globeSupported) return;
    setMapProjection(next);
    try {
      window.localStorage.setItem('lovedones_map_projection_v1', next);
    } catch {
      // ignore storage failures
    }
  }

  function handleToggleTerminator() {
    setShowTerminator((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('lovedones_map_terminator_v1', next ? 'on' : 'off');
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }

  function handleZoomStep(delta: 1 | -1) {
    setZoomAction({ delta, nonce: Date.now() + Math.random() });
  }

  const showInAppAlertToast = useCallback((item: AlertToastItem) => {
    setChatToast(item);
    if (chatToastTimerRef.current !== null) {
      window.clearTimeout(chatToastTimerRef.current);
    }
    chatToastTimerRef.current = window.setTimeout(() => {
      setChatToast((prev) => (prev?.id === item.id ? null : prev));
    }, 6000);
  }, []);

  const playSoundCue = useCallback(async (eventId: SoundEventId): Promise<boolean> => {
    const prefs = soundPrefsRef.current;
    const effectivePrefs = chatAlertsEnabledRef.current ? prefs : { ...prefs, muted: true };
    return sharedAudioEngine.playEvent({
      eventId,
      preferences: effectivePrefs,
      soundLibrary: soundLibraryRef.current,
      accessToken: sessionTokenRef.current,
      customClips: customSoundClipsRef.current,
    });
  }, []);

  useEffect(() => {
    const handleFirstGesture = () => {
      void sharedAudioEngine.unlock();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
    window.addEventListener('keydown', handleFirstGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, []);

  useEffect(() => {
    const uid = session?.user.id ?? null;
    const loaded = readStoredSoundPreferences(uid);
    setSoundPrefs(loaded);
    if (loaded.muted) {
      setChatAlertsEnabled(false);
    }
    let cancelled = false;
    void listCustomSoundClips(uid).then((clips) => {
      if (!cancelled) {
        setCustomSoundClips(clips);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session?.user.id]);

  function handleUpdateSoundPrefs(updater: (prev: SoundPreferences) => SoundPreferences) {
    const next = updater(soundPrefsRef.current);
    soundPrefsRef.current = next;
    setSoundPrefs(next);
    writeStoredSoundPreferences(session?.user.id ?? null, next);
    setChatAlertsEnabled(!next.muted);
  }

  function handleResetSoundSettings() {
    const uid = session?.user.id ?? null;
    writeStoredSoundPreferences(uid, DEFAULT_SOUND_PREFERENCES);
    setSoundPrefs(DEFAULT_SOUND_PREFERENCES);
    setChatAlertsEnabled(true);
    setCustomSoundClips({});
    void clearAllCustomSoundClips(uid);
  }

  function handleResetNorth() {
    setResetNorthNonce((n) => n + 1);
    void playSoundCue('map_snap');
  }

  function handleLocateOrShareGps() {
    if (!geoSharing) {
      setGeoSharing(true);
    }
    if (selfLocation) {
      setSelectedUserId(null);
      setSelectedPlaceId(null);
      setMapViewMode((prev) => (prev === 'places' ? 'live' : prev));
      setFocusCoords({
        latitude: selfLocation.latitude,
        longitude: selfLocation.longitude,
        zoom: 15,
        nonce: Date.now(),
      });
    }
  }

  useEffect(() => {
    const syncStoredTheme = () => {
      setMapThemePreference(readStoredThemePreference());
    };
    window.addEventListener(THEME_CHANGE_EVENT, syncStoredTheme);
    window.addEventListener('storage', syncStoredTheme);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, syncStoredTheme);
      window.removeEventListener('storage', syncStoredTheme);
    };
  }, []);

  const resolvedMapTheme = resolveMapTheme(mapThemePreference, systemPrefersDark);
  const { customization, activityColors, updateCustomization, resetCustomization } =
    useUserCustomization(session?.user.id ?? null, resolvedMapTheme);
  const resolvedInterfaceTokens = useMemo(
    () => resolveInterfaceThemeTokens(customization, resolvedMapTheme),
    [customization, resolvedMapTheme],
  );
  const resolvedFallbackTrailColor = useMemo(
    () => resolveFallbackTrailColor(customization, resolvedInterfaceTokens, resolvedMapTheme),
    [customization, resolvedInterfaceTokens, resolvedMapTheme],
  );
  const resolvedPlaceColors = useMemo(
    () => ({
      group: customization.mapAccents.groupPlaceColor,
      private: customization.mapAccents.privatePlaceColor,
    }),
    [customization.mapAccents.groupPlaceColor, customization.mapAccents.privatePlaceColor],
  );

  function handleToggleChatAlerts() {
    void sharedAudioEngine.unlock();
    setChatAlertsEnabled((prev) => {
      const next = !prev;
      setSoundPrefs((prevPrefs) => {
        const updatedPrefs = { ...prevPrefs, muted: !next };
        writeStoredSoundPreferences(session?.user.id ?? null, updatedPrefs);
        return updatedPrefs;
      });
      if (next) {
        void sharedAudioEngine.playEvent({
          eventId: 'ui_toggle_on',
          preferences: { ...soundPrefsRef.current, muted: false },
          soundLibrary: soundLibraryRef.current,
          accessToken: sessionTokenRef.current,
          customClips: customSoundClipsRef.current,
        });
      }
      return next;
    });
  }

  async function handleEnableBrowserNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    await sharedAudioEngine.unlock();
    let granted = Notification.permission === 'granted';
    try {
      if (pushSupported && session?.accessToken) {
        await subscribeToWebPush(session.accessToken);
        setPushSubscribed(true);
        setBrowserNotifyPermission(Notification.permission);
        granted = Notification.permission === 'granted';
      } else {
        const result = await Notification.requestPermission();
        setBrowserNotifyPermission(result);
        granted = result === 'granted';
      }
    } catch {
      if ('Notification' in window) {
        setBrowserNotifyPermission(Notification.permission);
        granted = Notification.permission === 'granted';
      }
    }
    if (granted) {
      const playedSound = await playSoundCue('invite_or_approval');
      await showSystemNotification({
        title: 'Notification alerts enabled',
        body: 'You will now receive foreground chat, check-in, and place alerts.',
        tag: 'lovedones-alerts-enabled',
        silent: playedSound,
      });
    }
  }

  async function handleToggleWebPush() {
    if (!session) return;
    setPushError(null);
    setPushFeedback(null);
    setPushBusy(true);
    try {
      if (pushSubscribed) {
        await unsubscribeFromWebPush(session.accessToken);
        setPushSubscribed(false);
        setPushFeedback('Push alerts disabled');
      } else {
        await subscribeToWebPush(session.accessToken);
        setPushSubscribed(true);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          setBrowserNotifyPermission(Notification.permission);
        }
        setPushFeedback('Background push alerts enabled');
      }
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Failed to update push alerts');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestWebPush() {
    if (!session) return;
    setPushError(null);
    setPushFeedback(null);
    setPushBusy(true);
    try {
      const res = await apiTestWebPush(session.accessToken);
      if (res.sent > 0) {
        setPushFeedback(`Test notification sent (${res.sent})`);
      } else {
        setPushError('No active push subscription delivered — try re-enabling alerts.');
      }
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Failed to send test push');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleInstallPwa() {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      const choice = await installPromptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPromptEvent(null);
      }
    } catch {
      // ignore cancelled install prompt
    }
  }

  useEffect(() => {
    if (!groupPopoverOpen && !menuOpen && !mobileControlsOpen && !desktopMapOptionsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setGroupPopoverOpen(false);
        setMenuOpen(false);
        setMobileControlsOpen(false);
        setDesktopMapOptionsOpen(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (leftDockRef.current && !leftDockRef.current.contains(target)) {
        setGroupPopoverOpen(false);
        setMenuOpen(false);
      }
      if (mobileControlsRef.current && !mobileControlsRef.current.contains(target)) {
        setMobileControlsOpen(false);
      }
      if (desktopControlsRef.current && !desktopControlsRef.current.contains(target)) {
        setDesktopMapOptionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [groupPopoverOpen, menuOpen, mobileControlsOpen, desktopMapOptionsOpen]);

  function openChatTab() {
    setGroupPopoverOpen(false);
    setMenuOpen(false);
    setRightOpen(true);
    setInspectorTab('chat');
    setUnreadChatCount(0);
    setChatToast(null);
  }

  const refreshMapRegions = useCallback(async (bumpRevision = false) => {
    try {
      const data = await apiFetchMapRegions();
      setMapRegions(data.regions);
      setAllowMemberMapDownloads(data.allowMemberDownloads);
      if (data.featurePolicies) {
        setFeaturePolicies(data.featurePolicies);
      } else if (data.tileDownloadPolicy) {
        setFeaturePolicies((prev) => ({ ...prev, tileDownloadPolicy: data.tileDownloadPolicy! }));
      }
      if (data.jobs) {
        setMapJobs(data.jobs);
      }
      setMapRegionsLoaded(true);
      if (bumpRevision) {
        setRegionsRevision((prev) => prev + 1);
      }
    } catch {
      // ignore transient region lookup errors
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    void refreshMapRegions(false);
    void apiFetchFeaturePolicies(session.accessToken)
      .then((res) => {
        setFeaturePolicies(res.policies);
        setAllowMemberMapDownloads(res.policies.tileDownloadPolicy !== 'disabled');
        if (res.soundLibrary) {
          setSoundLibraryStatus(res.soundLibrary);
        }
      })
      .catch(() => {});
    void apiFetchMyMapDownloadRequest(session.accessToken)
      .then((res) => {
        setMyTileDownloadRequest(res);
      })
      .catch(() => {});
    setShareLinksLoading(true);
    void apiListShareLinks(session.accessToken)
      .then((list) => {
        setShareLinks(list);
        setShareLinksLoaded(true);
      })
      .catch(() => {})
      .finally(() => setShareLinksLoading(false));
  }, [session, refreshMapRegions]);

  async function handleCreateShareLink() {
    if (!session || !activeGroup) return;
    setShareLinkError(null);
    setShareLinkBusy(true);
    try {
      const created = await withMinDelay(
        apiCreateShareLink(session.accessToken, {
          groupId: activeGroup.id,
          durationMinutes: shareDurationMinutes,
          label: shareLabelInput.trim() || undefined,
          allowGuestSharing: shareAllowMutual,
        }),
      );
      setShareLinks((prev) => [created, ...prev]);
      setShareLabelInput('');
    } catch (err) {
      setShareLinkError(err instanceof Error ? err.message : 'Failed to create share link');
    } finally {
      setShareLinkBusy(false);
    }
  }

  async function handleRevokeShareLink(token: string) {
    if (!session) return;
    setShareLinkError(null);
    setShareLinkBusy(true);
    try {
      await apiRevokeShareLink(session.accessToken, token);
      setShareLinks((prev) => prev.filter((item) => item.token !== token));
    } catch (err) {
      setShareLinkError(err instanceof Error ? err.message : 'Failed to revoke share link');
    } finally {
      setShareLinkBusy(false);
    }
  }

  const activeMapJob = useMemo(
    () =>
      mapJobs.find(
        (j) => j.status === 'queued' || j.status === 'resolving' || j.status === 'downloading',
      ) ?? null,
    [mapJobs],
  );

  useEffect(() => {
    if (!session?.accessToken || !activeMapJob) return;
    const accessToken = session.accessToken;
    const timer = window.setInterval(() => {
      void apiFetchMapJobs(accessToken)
        .then((jobs) => {
          setMapJobs(jobs);
          const finishedNow = jobs.find((j) => j.id === activeMapJob.id && j.status === 'completed');
          const failedNow = jobs.find((j) => j.id === activeMapJob.id && j.status === 'failed');
          if (finishedNow) {
            setMapDownloadError(null);
            setDismissedUncoveredKey(null);
            void refreshMapRegions(true);
            void playSoundCue('progress_complete');
          } else if (failedNow) {
            setMapDownloadError(failedNow.error ?? 'Failed to download map tiles');
            void playSoundCue('action_error');
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [session?.accessToken, activeMapJob, refreshMapRegions]);

  const uncoveredTarget = useMemo(() => {
    if (!mapRegionsLoaded) return null;

    let candidate: { latitude: number; longitude: number; contextLabel: string } | null = null;
    if (selectedUserId) {
      const targetUser = locations.find((l) => l.userId === selectedUserId);
      if (targetUser && !isPointCoveredByRegions(targetUser.latitude, targetUser.longitude, mapRegions)) {
        candidate = {
          latitude: targetUser.latitude,
          longitude: targetUser.longitude,
          contextLabel: `${targetUser.username}'s area`,
        };
      }
    }
    if (!candidate && selfLocation) {
      if (!isPointCoveredByRegions(selfLocation.latitude, selfLocation.longitude, mapRegions)) {
        candidate = {
          latitude: selfLocation.latitude,
          longitude: selfLocation.longitude,
          contextLabel: 'your location',
        };
      }
    }
    if (!candidate && mapViewport && mapViewport.zoom >= 9) {
      if (!isPointCoveredByRegions(mapViewport.latitude, mapViewport.longitude, mapRegions)) {
        candidate = {
          latitude: mapViewport.latitude,
          longitude: mapViewport.longitude,
          contextLabel: 'this area',
        };
      }
    }
    if (!candidate) return null;

    const coordKey = `${candidate.latitude.toFixed(1)},${candidate.longitude.toFixed(1)}`;
    return { ...candidate, coordKey };
  }, [mapRegionsLoaded, mapRegions, selectedUserId, locations, selfLocation, mapViewport]);

  async function handleRequestMapDownload(lat: number, lon: number, cityName?: string) {
    if (!session) return;
    setMapDownloadBusy(true);
    setMapDownloadError(null);
    setMapDownloadNotice(null);
    try {
      const res = await withMinDelay(
        apiRequestMapDownload(session.accessToken, {
          latitude: lat,
          longitude: lon,
          cityName,
        }),
        500,
      );
      if (res.alreadyCovered) {
        if (res.regions) {
          setMapRegions(res.regions);
          setRegionsRevision((prev) => prev + 1);
        } else {
          await refreshMapRegions(true);
        }
        setDismissedUncoveredKey(null);
      } else if (res.pendingApproval && res.request) {
        setMyTileDownloadRequest({ hasRequested: true, request: res.request });
        setMapDownloadNotice(
          `Tile download request for ${res.request.displayName ?? res.request.cityName ?? 'this area'} sent for Host Admin approval.`,
        );
      } else if (res.job) {
        setMapJobs((prev) => [res.job!, ...prev.filter((j) => j.id !== res.job!.id)]);
      }
    } catch (err) {
      setMapDownloadError(err instanceof Error ? err.message : 'Unable to request map download');
    } finally {
      setMapDownloadBusy(false);
    }
  }

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId],
  );
  const activeGroupNameRef = useRef<string>('');
  activeGroupNameRef.current = activeGroup?.name ?? 'Group Chat';

  useEffect(() => {
    const clearIfViewingChat = () => {
      if (
        typeof document !== 'undefined' &&
        !document.hidden &&
        rightOpenRef.current &&
        inspectorTabRef.current === 'chat'
      ) {
        setUnreadChatCount(0);
        setChatToast(null);
      }
    };

    clearIfViewingChat();
    window.addEventListener('focus', clearIfViewingChat);
    document.addEventListener('visibilitychange', clearIfViewingChat);
    return () => {
      window.removeEventListener('focus', clearIfViewingChat);
      document.removeEventListener('visibilitychange', clearIfViewingChat);
    };
  }, [rightOpen, inspectorTab, activeGroup?.id]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title =
      unreadChatCount > 0
        ? `(${unreadChatCount}) LovedOnes — Private Group Map`
        : 'LovedOnes — Private Group Map';
    return () => {
      document.title = 'LovedOnes — Private Group Map';
    };
  }, [unreadChatCount]);

  useEffect(() => {
    if (rightOpen && inspectorTab === 'chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, rightOpen, inspectorTab]);

  const chatMessagesById = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages],
  );

  useEffect(() => {
    if (!session || !activeGroup || !rightOpen || inspectorTab !== 'chat') return;
    const isVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    if (!isVisible) return;
    const latestServerMsg = [...messages]
      .reverse()
      .find((m) => m.deliveryState !== 'sending' && m.deliveryState !== 'failed');
    if (!latestServerMsg) return;
    if (lastMarkedReadRef.current === latestServerMsg.id) return;
    lastMarkedReadRef.current = latestServerMsg.id;

    if (socketRef.current?.connected) {
      socketRef.current.emit('chat:read', {
        groupId: activeGroup.id,
        lastReadMessageId: latestServerMsg.id,
      });
    } else {
      void apiMarkGroupChatRead(session.accessToken, activeGroup.id, latestServerMsg.id).catch(
        () => {},
      );
    }
  }, [session, activeGroup, rightOpen, inspectorTab, messages]);

  const isPickingPlace =
    rightOpen && inspectorTab === 'places' && activeGroup?.myRole === 'ADMIN';

  const draftPlace = useMemo(() => {
    if (!isPickingPlace || !placeLat.trim() || !placeLon.trim()) return null;
    const lat = Number(placeLat);
    const lon = Number(placeLon);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      return null;
    }
    return { latitude: lat, longitude: lon, name: placeName };
  }, [isPickingPlace, placeLat, placeLon, placeName]);

  const pendingIncomingCount = useMemo(
    () =>
      session
        ? locationRequests.filter(
          (r) => r.targetUserId === session.user.id && r.status === 'pending',
        ).length
        : 0,
    [locationRequests, session],
  );

  const refreshGroups = useCallback(async (token: string) => {
    const list = await apiFetchGroups(token);
    setGroups(list);
    setGroupsLoaded(true);
    setActiveGroupId((prev) => (prev && list.some((g) => g.id === prev) ? prev : list[0]?.id ?? ''));
    return list;
  }, []);

  useEffect(() => {
    if (!session?.user.id || !initialMapViewport) return;
    if (initialMapViewport.activeGroupId) {
      setActiveGroupId((prev) => prev || initialMapViewport.activeGroupId || '');
    }
    if (initialMapViewport.focusedUserId) {
      setSelectedUserId((prev) => prev ?? initialMapViewport.focusedUserId);
    }
  }, [session?.user.id, initialMapViewport]);

  const flushSavedMapViewport = useCallback(
    (vpOverride?: { latitude: number; longitude: number; zoom: number; bearing?: number } | null) => {
      const uid = session?.user.id;
      const vp = vpOverride ?? mapViewportRef.current;
      if (!uid || !vp) return;
      writeSavedMapViewport(uid, {
        center: [vp.longitude, vp.latitude],
        zoom: vp.zoom,
        bearing: vp.bearing ?? 0,
        focusedUserId: selectedUserIdRef.current,
        activeGroupId: activeGroupIdRef.current || null,
      });
    },
    [session?.user.id],
  );

  const handleMapViewportChange = useCallback(
    (vp: { latitude: number; longitude: number; zoom: number; bearing: number }) => {
      setMapViewport(vp);
      mapViewportRef.current = vp;
      if (!session?.user.id) return;
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
      }
      viewportSaveTimerRef.current = window.setTimeout(() => {
        viewportSaveTimerRef.current = null;
        flushSavedMapViewport(vp);
      }, 250);
    },
    [session?.user.id, flushSavedMapViewport],
  );

  useEffect(() => {
    if (!session?.user.id || !mapViewportRef.current) return;
    flushSavedMapViewport();
  }, [session?.user.id, selectedUserId, activeGroupId, flushSavedMapViewport]);

  useEffect(() => {
    return () => {
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = null;
      }
      flushSavedMapViewport();
    };
  }, [flushSavedMapViewport]);

  useEffect(() => {
    if (!session) {
      setGroupsLoaded(false);
      return;
    }
    const token = session.accessToken;
    void refreshGroups(token).catch(() => { });
    void apiGetMe(token)
      .then((res) => {
        const prev = sessionRef.current ?? loadSession();
        if (!prev || prev.accessToken !== token) return;
        const next: StoredSession = { ...prev, user: res.user };
        sessionRef.current = next;
        saveSession(next);
        setSession(next);
      })
      .catch(() => { });
    void apiGetTrackerTokenStatus(token)
      .then((st) => {
        setTrackerActive(st.active);
        setTrackerTtlSeconds(st.ttlSeconds);
      })
      .catch(() => { });
  }, [session?.accessToken, refreshGroups]);

  function handleCopyText(key: string, value: string) {
    void navigator.clipboard.writeText(value);
    setCopiedField(key);
    void playSoundCue('invite_or_approval');
    setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
  }

  async function handleGenerateTrackerToken() {
    if (!session) return;
    setTrackerLoading(true);
    setTrackerFeedback(null);
    try {
      const created = await withMinDelay(
        apiCreateTrackerToken(session.accessToken, trackerDays),
      );
      setTrackerIssued(created);
      setTrackerActive(true);
      setTrackerTtlSeconds(created.expiresInDays * 86400);
      setTrackerFeedback('Tracker token ready');
    } catch (err) {
      setGeoStatus(err instanceof Error ? err.message : 'Failed to generate tracker token');
    } finally {
      setTrackerLoading(false);
    }
  }

  async function handleRevokeTrackerToken() {
    if (!session) return;
    setTrackerLoading(true);
    setTrackerFeedback(null);
    try {
      await withMinDelay(apiRevokeTrackerToken(session.accessToken));
      setTrackerIssued(null);
      setTrackerActive(false);
      setTrackerTtlSeconds(0);
      setTrackerFeedback('Tracker token revoked');
    } catch {
      // ignore
    } finally {
      setTrackerLoading(false);
    }
  }

  // Socket.io connection for live updates
  useEffect(() => {
    if (!session) return;

    const { realtimeBase } = getServiceBaseUrls();
    const socket = io(realtimeBase || undefined, {
      auth: { token: session.accessToken },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    let hasConnectedOnce = false;
    socket.on('connect', () => {
      if (hasConnectedOnce) {
        void playSoundCue('socket_connect');
      }
      hasConnectedOnce = true;
      if (activeGroup) {
        socket.emit('group:join', activeGroup.id);
        void apiFetchGroupLocations(session.accessToken, activeGroup.id)
          .then(setLocations)
          .catch(() => {});
      }
      void apiFetchAppVersion(WEB_APP_VERSION, 'web')
        .then((info) => {
          if (info.updateAvailable) setWebVersionInfo(info);
        })
        .catch(() => {});
    });

    socket.on('disconnect', () => {
      if (hasConnectedOnce) {
        void playSoundCue('socket_disconnect');
      }
    });

    socket.on('connect_error', (err) => {
      if (err instanceof Error && err.message === 'ACCOUNT_REMOVED') {
        triggerAccountRemovedNotification(ACCOUNT_REMOVED_DEFAULT_MESSAGE);
      }
    });

    socket.on('account:removed', (evt: { reason?: string }) => {
      triggerAccountRemovedNotification(evt?.reason || ACCOUNT_REMOVED_DEFAULT_MESSAGE);
    });

    socket.on('location:update', (update: LocationBroadcast) => {
      setLocations((prev) => {
        if (activeGroup && update.groupId !== activeGroup.id) return prev;
        const idx = prev.findIndex((p) => p.userId === update.userId);
        if (idx === -1) return [...prev, update];
        const next = [...prev];
        next[idx] = update;
        return next;
      });
    });

    socket.on('location:removed', (evt: { groupId: string; userId: string }) => {
      setLocations((prev) => {
        if (activeGroup && evt.groupId !== activeGroup.id) return prev;
        return prev.filter((p) => p.userId !== evt.userId);
      });
    });

    socket.on('presence:update', (evt: MemberPresenceUpdate) => {
      setLocations((prev) => {
        if (activeGroup && evt.groupId !== activeGroup.id) return prev;
        return prev.map((loc) =>
          loc.userId === evt.userId
            ? {
                ...loc,
                lastHeartbeatAt: evt.lastHeartbeatAt,
                trackingState: evt.trackingState,
                batteryLevel:
                  evt.batteryLevel !== undefined ? evt.batteryLevel : loc.batteryLevel,
              }
            : loc,
        );
      });
    });

    socket.on(
      'member:privacy:updated',
      (evt: { userId: string; groupId: string; privacy: PrivacyMode }) => {
        setGroups((prev) =>
          prev.map((grp) =>
            grp.id !== evt.groupId
              ? grp
              : {
                  ...grp,
                  myPrivacy: evt.userId === session.user.id ? evt.privacy : grp.myPrivacy,
                  members: grp.members.map((m) =>
                    m.userId === evt.userId ? { ...m, privacy: evt.privacy } : m,
                  ),
                },
          ),
        );
      },
    );

    socket.on('chat:message', (msg: ChatMessage) => {
      const isMatchingGroup = !activeGroup || msg.groupId === activeGroup.id;
      setMessages((prev) => {
        if (!isMatchingGroup) return prev;
        if (prev.some((m) => m.id === msg.id)) return prev;
        const optIdx = prev.findIndex(
          (m) =>
            m.deliveryState === 'sending' &&
            m.senderId === msg.senderId &&
            m.content === msg.content,
        );
        if (optIdx !== -1) {
          const next = [...prev];
          next[optIdx] = { ...msg, deliveryState: 'sent' };
          return next;
        }
        return [...prev, { ...msg, deliveryState: 'sent' }];
      });

      if (!isMatchingGroup) return;
      if (msg.senderId === session.user.id) return;
      if (notifiedMessageIdsRef.current.has(msg.id)) return;
      notifiedMessageIdsRef.current.add(msg.id);

      const viewingChatRightNow =
        typeof document !== 'undefined' &&
        !document.hidden &&
        rightOpenRef.current &&
        inspectorTabRef.current === 'chat';

      if (viewingChatRightNow) return;

      setUnreadChatCount((c) => c + 1);
      showInAppAlertToast({
        id: `chat-${msg.id}`,
        title: msg.senderUsername,
        subtitle: activeGroupNameRef.current || 'Chat',
        body: msg.content,
        avatarUrl: msg.senderAvatarUrl ?? null,
        tab: 'chat',
      });

      const cueId: SoundEventId =
        msg.kind === 'system_place_created' ? 'chat_system_place' : 'chat_receive';
      void playSoundCue(cueId).then((playedSound) => {
        if (chatAlertsEnabledRef.current) {
          void showSystemNotification({
            title: `${msg.senderUsername} · ${activeGroupNameRef.current || 'Group Chat'}`,
            body: msg.content,
            tag: `lovedones-chat-${msg.groupId}`,
            silent: playedSound,
            groupId: msg.groupId,
            tab: 'chat',
            onClick: () => openChatTab(),
          });
        }
      });
    });

    socket.on('chat:read_updated', (cursor: GroupChatReadCursor) => {
      if (activeGroup && cursor.groupId !== activeGroup.id) return;
      setReadCursors((prev) => mergeChatReadCursor(prev, cursor));
    });

    socket.on('checkin:request', (req: LocationRequestItem) => {
      const isMatchingGroup = !activeGroup || req.groupId === activeGroup.id;
      setLocationRequests((prev) => {
        if (!isMatchingGroup) return prev;
        if (prev.some((r) => r.id === req.id)) return prev;
        return [req, ...prev];
      });
      if (!isMatchingGroup || req.requesterId === session.user.id) return;
      const body = req.message
        ? `Asked for a check-in: "${req.message}"`
        : 'Asked for a location check-in';
      showInAppAlertToast({
        id: `checkin-req-${req.id}`,
        title: req.requesterUsername,
        subtitle: 'Check-in Request',
        body,
        tab: 'requests',
      });
      void playSoundCue('checkin_request').then((playedSound) => {
        if (chatAlertsEnabledRef.current) {
          void showSystemNotification({
            title: `${req.requesterUsername} requested a check-in`,
            body,
            tag: `lovedones-checkin-req-${req.id}`,
            silent: playedSound,
            groupId: req.groupId,
            tab: 'requests',
            onClick: () => {
              setRightOpen(true);
              setInspectorTab('requests');
            },
          });
        }
      });
    });

    socket.on('checkin:response', (req: LocationRequestItem) => {
      const isMatchingGroup = !activeGroup || req.groupId === activeGroup.id;
      setLocationRequests((prev) => {
        if (!isMatchingGroup) return prev;
        const exists = prev.some((r) => r.id === req.id);
        return exists ? prev.map((r) => (r.id === req.id ? req : r)) : [req, ...prev];
      });
      if (!isMatchingGroup || req.targetUserId === session.user.id) return;
      const actionLabel = req.status === 'accepted' ? 'shared their location' : 'declined check-in';
      showInAppAlertToast({
        id: `checkin-res-${req.id}-${req.status}`,
        title: req.targetUsername,
        subtitle: 'Check-in Update',
        body: `${req.targetUsername} ${actionLabel}`,
        tab: 'requests',
      });
      void playSoundCue('checkin_response').then((playedSound) => {
        if (chatAlertsEnabledRef.current) {
          void showSystemNotification({
            title: `${req.targetUsername} ${actionLabel}`,
            body: activeGroupNameRef.current || 'Check-in update',
            tag: `lovedones-checkin-res-${req.id}`,
            silent: playedSound,
            groupId: req.groupId,
            tab: 'requests',
            onClick: () => {
              setRightOpen(true);
              setInspectorTab('requests');
            },
          });
        }
      });
    });

    socket.on('place:transition', (evt: PlaceTransitionEvent) => {
      const isMatchingGroup = !activeGroup || evt.groupId === activeGroup.id;
      setPlaceTransitions((prev) => {
        if (!isMatchingGroup) return prev;
        if (evt.id && prev.some((e) => e.id === evt.id)) return prev;
        return [evt, ...prev].slice(0, 30);
      });
      if (!isMatchingGroup || evt.userId === session.user.id) return;
      const actionVerb = evt.transition === 'enter' ? 'arrived at' : 'left';
      const title = `${evt.username} ${actionVerb} ${evt.placeName}`;
      showInAppAlertToast({
        id: `place-${evt.id ?? `${evt.placeId}-${evt.userId}-${evt.recordedAt}`}`,
        title: evt.username,
        subtitle: evt.placeName,
        body: title,
        tab: 'places',
      });
      const cueId: SoundEventId =
        evt.transition === 'enter' ? 'place_arrival' : 'place_departure';
      void playSoundCue(cueId).then((playedSound) => {
        if (chatAlertsEnabledRef.current) {
          void showSystemNotification({
            title,
            body: activeGroupNameRef.current || 'Place alert',
            tag: `lovedones-place-${evt.placeId}-${evt.userId}`,
            silent: playedSound,
            groupId: evt.groupId,
            tab: 'places',
            onClick: () => {
              setRightOpen(true);
              setInspectorTab('places');
            },
          });
        }
      });
    });

    socket.on('place:updated', (payload: { groupId: string; places: GroupPlace[] }) => {
      if (activeGroup && payload.groupId !== activeGroup.id) return;
      setPlaces((prev) => [...prev.filter((p) => p.isPrivate), ...payload.places]);
    });

    socket.on('place:private:updated', (payload: { places: GroupPlace[] }) => {
      setPlaces((prev) => [...payload.places, ...prev.filter((p) => !p.isPrivate)]);
    });

    socket.on('location:video:created', (snippet: LocationVideoSnippet) => {
      if (activeGroup && !snippet.groupIds.includes(activeGroup.id)) return;
      setLocationVideos((prev) =>
        prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
      );
      setTrailsMoments((prev) =>
        prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
      );
    });

    socket.on(
      'location:video:deleted',
      (evt: { groupId: string; snippetId: string }) => {
        if (activeGroup && evt.groupId !== activeGroup.id) return;
        setLocationVideos((prev) => prev.filter((v) => v.id !== evt.snippetId));
        setTrailsMoments((prev) => prev.filter((v) => v.id !== evt.snippetId));
        setActiveVideoModal((prev) =>
          prev && prev.snippet.id === evt.snippetId ? null : prev,
        );
      },
    );

    socket.on(
      'member:profile:updated',
      (evt: {
        userId: string;
        username: string;
        avatarUrl: string | null;
        haloColor?: string | null;
        fuzzCircleColor?: string | null;
      }) => {
        setLocations((prev) =>
          prev.map((loc) =>
            loc.userId === evt.userId
              ? {
                  ...loc,
                  username: evt.username,
                  avatarUrl: evt.avatarUrl,
                  haloColor: evt.haloColor ?? null,
                  fuzzCircleColor: evt.fuzzCircleColor ?? null,
                }
              : loc,
          ),
        );
        setGroups((prev) =>
          prev.map((grp) => ({
            ...grp,
            members: grp.members.map((m) =>
              m.userId === evt.userId
                ? {
                    ...m,
                    username: evt.username,
                    avatarUrl: evt.avatarUrl,
                    haloColor: evt.haloColor ?? null,
                    fuzzCircleColor: evt.fuzzCircleColor ?? null,
                  }
                : m,
            ),
          })),
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.senderId === evt.userId
              ? { ...m, senderUsername: evt.username, senderAvatarUrl: evt.avatarUrl }
              : m,
          ),
        );
        const prev = sessionRef.current ?? loadSession();
        if (prev && prev.user.id === evt.userId) {
          const next: StoredSession = {
            ...prev,
            user: {
              ...prev.user,
              username: evt.username,
              avatarUrl: evt.avatarUrl,
              haloColor: evt.haloColor ?? null,
              fuzzCircleColor: evt.fuzzCircleColor ?? null,
            },
          };
          sessionRef.current = next;
          saveSession(next);
          setSession(next);
        }
      },
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [session?.accessToken, activeGroup]);

  // Fetch snapshots when active group changes
  useEffect(() => {
    setUnreadChatCount(0);
    setChatToast(null);
    if (!session || !activeGroup) {
      setLocations([]);
      setLocationsLoading(false);
      setTrails([]);
      setMatchedTrails([]);
      setTrailsMeta(null);
      setLocationVideos([]);
      setTrailsMoments([]);
      setMessages([]);
      setPendingAttachments([]);
      setMessagesLoading(false);
      setLocationRequests([]);
      setRequestsLoading(false);
      setMyPrivacyOverrideUntil(null);
      setPlaces([]);
      setPlaceTransitions([]);
      setPlacesLoading(false);
      return;
    }

    void apiEnsureMediaSession(session.accessToken);

    const groupId = activeGroup.id;
    socketRef.current?.emit('group:join', groupId);

    const otherMembers = activeGroup.members.filter((m) => m.userId !== session.user.id);
    setCheckinTargetUserId((prev) =>
      prev && otherMembers.some((m) => m.userId === prev) ? prev : otherMembers[0]?.userId ?? '',
    );

    const cached = groupCacheRef.current.get(groupId);
    setTrails([]);
    setMatchedTrails([]);
    setTrailsMeta(null);

    if (cached?.locations !== undefined) {
      setLocations(cached.locations);
      setLocationsLoading(false);
    } else {
      setLocations([]);
      setLocationsLoading(true);
    }

    if (cached?.messages !== undefined) {
      setMessages(cached.messages);
      setReadCursors(cached.readCursors ?? []);
      setMessagesLoading(false);
    } else {
      setMessages([]);
      setReadCursors([]);
      setMessagesLoading(true);
    }
    lastMarkedReadRef.current = null;

    if (cached?.locationRequests !== undefined) {
      setLocationRequests(cached.locationRequests);
      setMyPrivacyOverrideUntil(cached.myPrivacyOverrideUntil ?? null);
      setRequestsLoading(false);
    } else {
      setLocationRequests([]);
      setMyPrivacyOverrideUntil(null);
      setRequestsLoading(true);
    }

    if (cached?.places !== undefined) {
      setPlaces(cached.places);
      setPlaceTransitions(cached.placeTransitions ?? []);
      setPlacesLoading(false);
    } else {
      setPlaces([]);
      setPlaceTransitions([]);
      setPlacesLoading(true);
    }

    let cancelled = false;
    let locationsRetryTimer: number | null = null;
    const loadLocations = (attempt = 0) => {
      void apiFetchGroupLocations(session.accessToken, groupId)
        .then((locs) => {
          if (cancelled) return;
          groupCacheRef.current.patch(groupId, { locations: locs });
          setLocations(locs);
          setLocationsLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          if (attempt < 2) {
            locationsRetryTimer = window.setTimeout(() => loadLocations(attempt + 1), 2000);
          } else {
            setLocationsLoading(false);
          }
        });
    };
    loadLocations();
    void apiFetchGroupChatWithReceipts(session.accessToken, groupId)
      .then(({ messages: msgs, readCursors: cursors }) => {
        if (cancelled) return;
        const normalized: ClientChatMessage[] = msgs.map((m) => ({
          ...m,
          deliveryState: 'sent',
        }));
        groupCacheRef.current.patch(groupId, {
          messages: normalized,
          readCursors: cursors,
        });
        setMessages(normalized);
        setReadCursors(cursors);
      })
      .catch(() => {
        if (!cancelled && cached?.messages === undefined) {
          setMessages([]);
          setReadCursors([]);
        }
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });
    void apiFetchLocationRequests(session.accessToken, groupId)
      .then((res) => {
        if (cancelled) return;
        groupCacheRef.current.patch(groupId, {
          locationRequests: res.requests,
          myPrivacyOverrideUntil: res.myPrivacyOverrideUntil,
        });
        setLocationRequests(res.requests);
        setMyPrivacyOverrideUntil(res.myPrivacyOverrideUntil);
      })
      .catch(() => {
        if (!cancelled && cached?.locationRequests === undefined) {
          setLocationRequests([]);
          setMyPrivacyOverrideUntil(null);
        }
      })
      .finally(() => {
        if (!cancelled) setRequestsLoading(false);
      });
    setPlaceScopeGroupId(activeGroup.myRole === 'ADMIN' ? groupId : 'private');
    void apiFetchAccessiblePlaces(session.accessToken, groupId)
      .then((res) => {
        if (cancelled) return;
        groupCacheRef.current.patch(groupId, {
          places: res.places,
          placeTransitions: res.recentTransitions,
        });
        setPlaces(res.places);
        setPlaceTransitions(res.recentTransitions);
      })
      .catch(() => {
        if (!cancelled && cached?.places === undefined) {
          setPlaces([]);
          setPlaceTransitions([]);
        }
      })
      .finally(() => {
        if (!cancelled) setPlacesLoading(false);
      });
    void apiFetchGroupLocationVideos(session.accessToken, groupId)
      .then((snippets) => {
        if (!cancelled) setLocationVideos(snippets);
      })
      .catch(() => {
        if (!cancelled) setLocationVideos([]);
      });

    return () => {
      cancelled = true;
      if (locationsRetryTimer !== null) {
        window.clearTimeout(locationsRetryTimer);
      }
    };
  }, [session, activeGroup]);

  // Load trails for the active time window when user switches map view to Trails
  useEffect(() => {
    if (!session || !activeGroup || mapViewMode !== 'trails') {
      setTimelapseFocusMode(false);
      setTimelapseFrame(null);
      setTrailsLoading(false);
      return;
    }

    let fromMs: number;
    let toMs: number;
    let limit = 2500;
    const now = Date.now();
    if (trailTimeRange.preset === 'custom') {
      if (trailTimeRange.customMode === 'day') {
        const start = new Date(`${trailTimeRange.customDay}T00:00:00`);
        const end = new Date(`${trailTimeRange.customDay}T23:59:59.999`);
        fromMs = Number.isNaN(start.getTime()) ? now - 86_400_000 : start.getTime();
        toMs = Number.isNaN(end.getTime()) ? now : end.getTime();
      } else {
        const start = new Date(`${trailTimeRange.customFrom}T00:00:00`);
        const end = new Date(`${trailTimeRange.customTo}T23:59:59.999`);
        fromMs = Number.isNaN(start.getTime()) ? now - 86_400_000 : start.getTime();
        toMs = Number.isNaN(end.getTime()) ? now : end.getTime();
      }
      if (fromMs > toMs) {
        [fromMs, toMs] = [toMs - 86_400_000, toMs];
      }
      limit = 8000;
    } else {
      const hours =
        trailTimeRange.preset === '30d'
          ? 24 * 30
          : trailTimeRange.preset === '7d'
            ? 24 * 7
            : trailTimeRange.preset === '3d'
              ? 24 * 3
              : 24;
      toMs = now;
      fromMs = now - hours * 60 * 60 * 1000;
      limit =
        trailTimeRange.preset === '30d'
          ? 8000
          : trailTimeRange.preset === '7d' || trailTimeRange.preset === '3d'
            ? 5000
            : 2500;
    }

    let cancelled = false;
    setTrails([]);
    setMatchedTrails([]);
    setTrailsMeta(null);
    setTrailsMoments([]);
    setTrailsLoading(true);
    const fromIso = new Date(fromMs).toISOString();
    const toIso = new Date(toMs).toISOString();
    void Promise.all([
      apiFetchGroupTrails(session.accessToken, activeGroup.id, {
        from: fromIso,
        to: toIso,
        userId: trailSelectedMemberId ?? undefined,
        limit,
      }),
      apiFetchGroupLocationVideos(session.accessToken, activeGroup.id, {
        from: fromIso,
        to: toIso,
        userId: trailSelectedMemberId ?? undefined,
      }).catch(() => [] as LocationVideoSnippet[]),
    ])
      .then(([res, moments]) => {
        if (cancelled) return;
        setTrails(res.trails);
        setMatchedTrails(res.matchedTrails);
        setTrailsMeta(res.meta ?? null);
        setTrailsMoments(moments);
      })
      .catch(() => {
        if (cancelled) return;
        setTrails([]);
        setMatchedTrails([]);
        setTrailsMeta(null);
        setTrailsMoments([]);
      })
      .finally(() => {
        if (!cancelled) setTrailsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [session, activeGroup, mapViewMode, trailTimeRange, trailSelectedMemberId]);

  // Foreground Web Geolocation watcher
  useEffect(() => {
    if (!geoSharing || !session) {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      geoAutoZoomedRef.current = false;
      setSelfLocation(null);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus('Browser geolocation unavailable');
      setGeoSharing(false);
      return;
    }

    let cancelled = false;
    geoAutoZoomedRef.current = false;
    setGeoStatus('Locating browser GPS...');
    const warmupGate = createGeoWarmupGate<{
      latitude: number;
      longitude: number;
      altitude: number | null;
      accuracy: number | null;
      speed: number | null;
      heading: number | null;
      batteryLevel: number | null;
      recordedAt: string;
    }>();

    const handleGeoPosition = (pos: GeolocationPosition) => {
      if (cancelled) return;
      const rawHeading = pos.coords.heading;
      const point = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        altitude: pos.coords.altitude ?? null,
        accuracy:
          typeof pos.coords.accuracy === 'number' && pos.coords.accuracy >= 0
            ? pos.coords.accuracy
            : null,
        speed:
          pos.coords.speed !== null && pos.coords.speed >= 0 ? pos.coords.speed : null,
        heading:
          typeof rawHeading === 'number' &&
          Number.isFinite(rawHeading) &&
          rawHeading >= 0 &&
          rawHeading <= 360
            ? rawHeading
            : null,
        batteryLevel: null,
        recordedAt: new Date(pos.timestamp || Date.now()).toISOString(),
      };

      setSelfLocation({
        latitude: point.latitude,
        longitude: point.longitude,
        accuracy: point.accuracy,
        recordedAt: point.recordedAt,
      });

      if (!geoAutoZoomedRef.current) {
        geoAutoZoomedRef.current = true;
        setSelectedUserId(null);
        setSelectedPlaceId(null);
        setMapViewMode((prev) => (prev === 'places' ? 'live' : prev));
        setFocusCoords({
          latitude: point.latitude,
          longitude: point.longitude,
          zoom: 15,
          nonce: Date.now(),
        });
      }

      const accText =
        point.accuracy !== null ? ` (±${Math.round(point.accuracy)}m)` : '';

      const decision = warmupGate.evaluate(point);
      if (!decision.shouldUpload || !decision.pointToUpload) {
        setGeoStatus(
          `${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}${accText} · Refining startup accuracy...`,
        );
        return;
      }
      const uploadPoint = decision.pointToUpload;

      if (socketRef.current?.connected) {
        socketRef.current.emit(
          'location:batch',
          { points: [uploadPoint] },
          (ack?: { ok: boolean; inserted?: number; error?: string }) => {
            if (cancelled) return;
            if (ack && !ack.ok) {
              setGeoStatus(ack.error ?? 'Failed to upload GPS fix');
            } else if (
              ack &&
              ack.inserted === 0 &&
              uploadPoint.accuracy !== null &&
              uploadPoint.accuracy > 1000
            ) {
              setGeoStatus(
                `${uploadPoint.latitude.toFixed(4)}, ${uploadPoint.longitude.toFixed(4)}${accText} · Local only (>1km coarse fix)`,
              );
            }
          },
        );
      } else {
        void apiSendLocationBatch(session.accessToken, [uploadPoint]).catch(() => { });
      }

      setGeoStatus(
        `${uploadPoint.latitude.toFixed(4)}, ${uploadPoint.longitude.toFixed(4)}${accText} · ${new Date().toLocaleTimeString()}`,
      );
    };

    const handleGeoError = (err: GeolocationPositionError) => {
      if (cancelled) return;
      setGeoStatus(`Geolocation error: ${err.message}`);
    };

    navigator.geolocation.getCurrentPosition(handleGeoPosition, () => { }, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
    });

    const id = navigator.geolocation.watchPosition(handleGeoPosition, handleGeoError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
    });
    watchIdRef.current = id;

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(id);
      watchIdRef.current = null;
    };
  }, [geoSharing, session]);

  useEffect(() => {
    if (
      session &&
      groupsLoaded &&
      groups.length === 0 &&
      session.user.role !== 'HOST_ADMIN' &&
      !invitePromptDismissed &&
      !joinQrOpen
    ) {
      setJoinQrOnboardingPrompt(true);
      setJoinQrOpen(true);
    }
  }, [session, groupsLoaded, groups.length, invitePromptDismissed, joinQrOpen]);

  const PENDING_REG_STORAGE_KEY = 'lovedones_pending_reg_request_v1';

  useEffect(() => {
    if (session) return;
    let cancelled = false;
    void apiFetchPublicConfig()
      .then((cfg) => {
        if (!cancelled) setPublicConfig(cfg);
      })
      .catch(() => {});

    let savedId: string | undefined;
    try {
      savedId = window.localStorage.getItem(PENDING_REG_STORAGE_KEY) || undefined;
    } catch {
      savedId = undefined;
    }
    void apiFetchRegistrationRequestStatus(savedId)
      .then((res) => {
        if (cancelled || !res.request) return;
        if (res.request.status === 'PENDING') {
          setPendingRequest(res.request);
        } else if (savedId) {
          setPendingRequest(res.request);
          try {
            window.localStorage.removeItem(PENDING_REG_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [session]);

  useEffect(() => {
    if (session || !pendingRequest || pendingRequest.status !== 'PENDING') return;
    const countdownTimer = window.setInterval(() => setPendingNowMs(Date.now()), 1000);
    const pollTimer = window.setInterval(() => {
      void apiFetchRegistrationRequestStatus(pendingRequest.id)
        .then((res) => {
          if (!res.request) return;
          setPendingRequest(res.request);
          if (res.request.status !== 'PENDING') {
            try {
              window.localStorage.removeItem(PENDING_REG_STORAGE_KEY);
            } catch {
              // ignore storage errors
            }
            if (res.request.status === 'APPROVED') {
              setEmail(res.request.email);
            }
          }
        })
        .catch(() => {});
    }, 4000);
    return () => {
      window.clearInterval(countdownTimer);
      window.clearInterval(pollTimer);
    };
  }, [session, pendingRequest]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const boundToken = preAuthInvite?.token;
      const requireApproval = publicConfig ? publicConfig.requireAdminApproval : true;
      if (authMode === 'register' && requireApproval) {
        const res = await withMinDelay(() =>
          apiCreateRegistrationRequest({
            email,
            username,
            password,
            ...(boundToken ? { inviteToken: boundToken } : {}),
          }),
        );
        setPendingRequest(res.request);
        setPendingNowMs(Date.now());
        setPreAuthInvite(null);
        try {
          window.localStorage.setItem(PENDING_REG_STORAGE_KEY, res.request.id);
        } catch {
          // ignore storage errors
        }
        return;
      }

      const nextSession = await withMinDelay(async () => {
        const authed =
          authMode === 'login'
            ? await apiLogin(email, password)
            : await apiRegister({
                email,
                username,
                password,
                ...(boundToken ? { inviteToken: boundToken } : {}),
              });

        if (authMode === 'login' && boundToken) {
          await apiJoinInvite(authed.accessToken, boundToken).catch(() => {});
        }
        return authed;
      });

      setPreAuthInvite(null);
      setPendingRequest(null);
      setInvitePromptDismissed(Boolean(boundToken));
      setGroupsLoaded(false);
      saveSession(nextSession);
      setSession(nextSession);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !newGroupName.trim()) return;
    setCreatingGroup(true);
    try {
      const created = await withMinDelay(async () => {
        const res = await apiCreateGroup(session.accessToken, newGroupName.trim());
        await refreshGroups(session.accessToken);
        return res;
      });
      setNewGroupName('');
      setShowNewGroupForm(false);
      setActiveGroupId(created.id);
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handlePrivacyChange(mode: PrivacyMode) {
    if (!session || !activeGroup || privacySavingMode) return;
    setPrivacySavingMode(mode);
    setPrivacyFeedback(null);
    try {
      await withMinDelay(async () => {
        await apiUpdatePrivacy(session.accessToken, activeGroup.id, mode);
        await refreshGroups(session.accessToken);
      });
      setPrivacyFeedback(mode);
      window.setTimeout(() => {
        setPrivacyFeedback((prev) => (prev === mode ? null : prev));
      }, 2400);
    } finally {
      setPrivacySavingMode(null);
    }
  }

  async function handleSendTestPing() {
    if (!session || sendingTestPing) return;
    setSendingTestPing(true);
    const jitterLat = 52.5069 + (Math.random() - 0.5) * 0.02;
    const jitterLon = 13.4448 + (Math.random() - 0.5) * 0.02;
    const point = {
      latitude: Number(jitterLat.toFixed(6)),
      longitude: Number(jitterLon.toFixed(6)),
      altitude: 35,
      accuracy: 10,
      speed: 1.4,
      batteryLevel: 94,
      recordedAt: new Date().toISOString(),
    };
    try {
      await withMinDelay(async () => {
        if (socketRef.current?.connected) {
          socketRef.current.emit('location:batch', { points: [point] });
        } else {
          await apiSendLocationBatch(session.accessToken, [point]);
        }
      }, 450);
      setGeoStatus(`Ping ${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}`);
    } finally {
      setSendingTestPing(false);
    }
  }

  async function uploadFilesToChat(files: FileList | File[]) {
    if (!session || !activeGroup) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    const remainingSlots = Math.max(0, 6 - pendingAttachments.length);
    if (remainingSlots === 0) {
      setChatAttachmentError('Up to 6 attachments can be sent per message.');
      return;
    }
    const batch = list.slice(0, remainingSlots);
    setChatAttachmentError(null);
    setUploadingAttachmentCount((c) => c + batch.length);
    try {
      const uploaded: MessageAttachment[] = [];
      for (const file of batch) {
        const att = await apiUploadChatAttachment(session.accessToken, activeGroup.id, file);
        uploaded.push(att);
      }
      setPendingAttachments((prev) => [...prev, ...uploaded].slice(0, 6));
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Failed to upload attachment');
    } finally {
      setUploadingAttachmentCount((c) => Math.max(0, c - batch.length));
    }
  }

  function stopVoiceMemoCleanup() {
    if (voiceRafRef.current !== null) {
      window.cancelAnimationFrame(voiceRafRef.current);
      voiceRafRef.current = null;
    }
    voiceAnalyserRef.current = null;
    if (voiceAudioCtxRef.current) {
      void voiceAudioCtxRef.current.close().catch(() => {});
      voiceAudioCtxRef.current = null;
    }
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceStreamRef.current) {
      for (const track of voiceStreamRef.current.getTracks()) {
        track.stop();
      }
      voiceStreamRef.current = null;
    }
    voiceRecorderRef.current = null;
    setVoiceRecording(false);
    setVoiceRecordMs(0);
    setVoiceLevels(Array(12).fill(0.08));
  }

  async function handleStartVoiceMemo() {
    if (!session || !activeGroup || voiceRecording) return;
    setChatAttachmentError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setChatAttachmentError('Microphone voice recording is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];
      voiceCancelOnStopRef.current = false;

      // Live Web Audio amplitude sampler for responsive equalizer feedback bars
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          voiceAudioCtxRef.current = ctx;
          voiceAnalyserRef.current = analyser;

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const timeData = new Uint8Array(analyser.fftSize);
          let lastUiTick = 0;

          const sampleLevels = (now: number) => {
            if (!voiceAnalyserRef.current) return;
            if (now - lastUiTick >= 45) {
              lastUiTick = now;
              analyser.getByteFrequencyData(freqData);
              analyser.getByteTimeDomainData(timeData);
              let sumSq = 0;
              for (let i = 0; i < timeData.length; i += 1) {
                const norm = (timeData[i]! - 128) / 128;
                sumSq += norm * norm;
              }
              const rms = Math.sqrt(sumSq / timeData.length);
              const boost = Math.min(1, rms * 5.2);
              const nextBars = Array.from({ length: 12 }, (_, idx) => {
                const bin = freqData[Math.min(freqData.length - 1, idx + 1)] ?? 0;
                const freqNorm = bin / 255;
                const centerBias = 1 - Math.abs(idx - 5.5) / 8.5;
                const combined = Math.max(boost * (0.55 + centerBias * 0.45), freqNorm * 0.9);
                return Math.max(0.08, Math.min(1, combined));
              });
              setVoiceLevels(nextBars);
            }
            voiceRafRef.current = window.requestAnimationFrame(sampleLevels);
          };
          voiceRafRef.current = window.requestAnimationFrame(sampleLevels);
        }
      } catch {
        // Ignore AudioContext visualizer failures and keep recording working
      }
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const cancelled = voiceCancelOnStopRef.current;
        const durationMs = Math.max(500, Date.now() - voiceStartedAtRef.current);
        const recMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0]!.trim() || 'audio/webm';
        const ext = recMime.includes('ogg') ? 'ogg' : recMime.includes('mp4') ? 'm4a' : 'webm';
        const voiceFilename = `voice-memo-${Date.now()}.${ext}`;
        const voiceFile = new File(voiceChunksRef.current, voiceFilename, { type: recMime });
        stopVoiceMemoCleanup();
        if (cancelled || !session || !activeGroup) return;
        if (voiceFile.size === 0) {
          setChatAttachmentError('No audio recorded — try recording a little longer.');
          return;
        }
        setUploadingAttachmentCount((c) => c + 1);
        void apiUploadChatAttachment(session.accessToken, activeGroup.id, voiceFile, {
          filename: voiceFilename,
          durationMs,
        })
          .then((att) => {
            setPendingAttachments((prev) => [...prev, att].slice(0, 6));
          })
          .catch((err) => {
            setChatAttachmentError(err instanceof Error ? err.message : 'Failed to upload voice memo');
          })
          .finally(() => {
            setUploadingAttachmentCount((c) => Math.max(0, c - 1));
          });
      };
      voiceRecorderRef.current = recorder;
      voiceStartedAtRef.current = Date.now();
      setVoiceRecording(true);
      setVoiceRecordMs(0);
      recorder.start(250);
      voiceTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - voiceStartedAtRef.current;
        setVoiceRecordMs(elapsed);
        if (elapsed >= 120_000 && recorder.state !== 'inactive') {
          recorder.stop();
        }
      }, 200);
    } catch (err) {
      stopVoiceMemoCleanup();
      setChatAttachmentError(err instanceof Error ? err.message : 'Microphone permission denied');
    }
  }

  function handleStopVoiceMemo(cancel = false) {
    voiceCancelOnStopRef.current = cancel;
    const rec = voiceRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopVoiceMemoCleanup();
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup || !session) return;
    const trimmed = chatInput.trim();
    const sentAttachments = pendingAttachments;
    const attachmentIds = sentAttachments.map((a) => a.id);
    if (!trimmed && attachmentIds.length === 0) return;

    setChatAttachmentError(null);
    const clientTempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: ClientChatMessage = {
      id: clientTempId,
      clientTempId,
      groupId: activeGroup.id,
      senderId: session.user.id,
      senderUsername: session.user.username,
      senderAvatarUrl: session.user.avatarUrl ?? null,
      content: trimmed,
      ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
      kind: 'text',
      createdAt: new Date().toISOString(),
      deliveryState: 'sending',
    };
    setMessages((prev) => [...prev, optimistic]);
    setChatInput('');
    setPendingAttachments([]);
    void playSoundCue('chat_send');

    if (socketRef.current?.connected) {
      socketRef.current.emit(
        'chat:send',
        {
          groupId: activeGroup.id,
          content: trimmed,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        },
        (ack?: { ok?: boolean; message?: ChatMessage; error?: string }) => {
          if (ack?.ok && ack.message) {
            const persisted = ack.message;
            setMessages((prev) => {
              if (prev.some((m) => m.id === persisted.id)) {
                return prev.filter((m) => m.id !== clientTempId);
              }
              return prev.map((m) =>
                m.id === clientTempId ? { ...persisted, deliveryState: 'sent' } : m,
              );
            });
          } else {
            void playSoundCue('action_error');
            if (ack?.error) setChatAttachmentError(ack.error);
            setMessages((prev) =>
              prev.map((m) => (m.id === clientTempId ? { ...m, deliveryState: 'failed' } : m)),
            );
          }
        },
      );
      return;
    }

    try {
      const persisted = await apiSendChatMessage(session.accessToken, activeGroup.id, {
        content: trimmed,
        ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
      });
      setMessages((prev) => {
        if (prev.some((m) => m.id === persisted.id)) {
          return prev.filter((m) => m.id !== clientTempId);
        }
        return prev.map((m) =>
          m.id === clientTempId ? { ...persisted, deliveryState: 'sent' } : m,
        );
      });
    } catch (err) {
      void playSoundCue('action_error');
      setChatAttachmentError(err instanceof Error ? err.message : 'Failed to send message');
      setMessages((prev) =>
        prev.map((m) => (m.id === clientTempId ? { ...m, deliveryState: 'failed' } : m)),
      );
    }
  }

  function handleSignOut() {
    const token = loadSession()?.accessToken;
    void unsubscribeFromWebPush(token);
    void apiClearMediaSession();
    setPushSubscribed(false);
    setGeoSharing(false);
    saveSession(null);
    setSession(null);
    setGroups([]);
    setGroupsLoaded(false);
    setJoinQrOpen(false);
    setJoinQrOnboardingPrompt(false);
    setInvitePromptDismissed(false);
    setLocations([]);
    setTrails([]);
    setMatchedTrails([]);
    setLocationVideos([]);
    setTrailsMoments([]);
    setActiveVideoModal(null);
    setShareVideoOpen(false);
    setPickingVideoCoords(false);
    setMessages([]);
    setPendingAttachments([]);
    setUnreadChatCount(0);
    setChatToast(null);
    setLocationRequests([]);
    setMyPrivacyOverrideUntil(null);
    setPlaces([]);
    setPlaceTransitions([]);
    setPlacesLoading(false);
    setLocationsLoading(false);
    setMessagesLoading(false);
    setRequestsLoading(false);
    setShareLinks([]);
    setShareLinksLoaded(false);
    setShareLinksLoading(false);
    groupCacheRef.current.clear();
  }

  async function handleSendCheckInRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !activeGroup || !checkinTargetUserId) return;
    setCheckinBusy(true);
    setCheckinError(null);
    setCheckinFeedback(null);
    try {
      const created = await withMinDelay(
        apiCreateLocationRequest(session.accessToken, activeGroup.id, {
          targetUserId: checkinTargetUserId,
          suggestedDurationMinutes: checkinDuration,
        }),
      );
      setLocationRequests((prev) =>
        prev.some((r) => r.id === created.id) ? prev : [created, ...prev],
      );
      setCheckinFeedback(`Request sent to ${created.targetUsername}`);
    } catch (err) {
      setCheckinError(err instanceof Error ? err.message : 'Failed to request check-in');
    } finally {
      setCheckinBusy(false);
    }
  }

  async function handleRespondCheckIn(requestId: string, action: 'accept' | 'decline') {
    if (!session || !activeGroup) return;
    setCheckinBusy(true);
    setCheckinRespondingId(requestId);
    setCheckinError(null);
    setCheckinFeedback(null);
    try {
      const res = await withMinDelay(
        apiRespondLocationRequest(session.accessToken, activeGroup.id, requestId, action),
      );
      setLocationRequests((prev) => prev.map((r) => (r.id === res.request.id ? res.request : r)));
      if (res.privacyOverrideUntil) {
        setMyPrivacyOverrideUntil(res.privacyOverrideUntil);
      }
      setCheckinFeedback(action === 'accept' ? 'Check-in accepted' : 'Check-in declined');
    } catch (err) {
      setCheckinError(err instanceof Error ? err.message : 'Failed to respond');
    } finally {
      setCheckinBusy(false);
      setCheckinRespondingId(null);
    }
  }

  async function handleCreatePlace(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    const latitude = Number(placeLat);
    const longitude = Number(placeLon);
    if (!placeName.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setPlaceError('Enter a name and valid coordinates (or click the map).');
      return;
    }
    const isPrivate = placeScopeGroupId === 'private' || !placeScopeGroupId;
    const targetGroupId = isPrivate ? null : placeScopeGroupId;
    setPlaceBusy(true);
    setPlaceError(null);
    setPlaceFeedback(null);
    try {
      const created = await withMinDelay(
        apiCreatePlace(session.accessToken, {
          name: placeName.trim(),
          latitude,
          longitude,
          radiusMeters: placeRadius,
          isPrivate,
          groupId: targetGroupId,
        }),
      );
      setPlaceName('');
      setPlaceLat('');
      setPlaceLon('');
      if (created.isPrivate || created.groupId === activeGroup?.id) {
        setPlaces((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
      }
      setPlaceFeedback(
        `Saved "${created.name}" (${created.isPrivate ? 'Private' : 'Shared with group'})`,
      );
      void playSoundCue('place_saved');
    } catch (err) {
      setPlaceError(err instanceof Error ? err.message : 'Failed to create place');
      void playSoundCue('action_error');
    } finally {
      setPlaceBusy(false);
    }
  }

  async function handleDeletePlace(placeId: string) {
    if (!session) return;
    setDeletingPlaceId(placeId);
    setPlaceFeedback(null);
    try {
      await withMinDelay(apiDeletePlace(session.accessToken, placeId), 500);
      setPlaces((prev) => prev.filter((p) => p.id !== placeId));
      setPlaceFeedback('Place removed');
      void playSoundCue('action_delete');
    } catch {
      void playSoundCue('action_error');
    } finally {
      setDeletingPlaceId(null);
    }
  }

  async function openForgotPasswordMode() {
    setForgotEmail(email.trim());
    setForgotMode(true);
    setForgotStep('request');
    setAuthError(null);
    setAuthNotice(null);
    setCheckingForgotStatus(true);
    try {
      const status = await apiFetchForgotPasswordStatus();
      setEmailRecoveryAvailable(status.emailRecoveryAvailable);
    } catch {
      // Fall back to request form if server does not expose the status endpoint
      setEmailRecoveryAvailable((prev) => prev ?? true);
    } finally {
      setCheckingForgotStatus(false);
    }
  }

  async function handleForgotPasswordRequest(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      const res = await withMinDelay(apiRequestPasswordReset(forgotEmail.trim()));
      setForgotStep('reset');
      setAuthNotice(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to request reset code';
      if (msg.toLowerCase().includes('not configured') && msg.toLowerCase().includes('admin')) {
        setEmailRecoveryAvailable(false);
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleForgotPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    if (forgotNewPassword.length < 8) {
      setAuthError('New password must be at least 8 characters');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setAuthError('New passwords do not match');
      return;
    }
    setAuthLoading(true);
    try {
      await withMinDelay(
        apiResetPasswordWithCode({
          email: forgotEmail.trim(),
          code: forgotCode.trim(),
          newPassword: forgotNewPassword,
        }),
      );
      setEmail(forgotEmail.trim());
      setPassword('');
      setForgotCode('');
      setForgotNewPassword('');
      setForgotConfirmPassword('');
      setForgotMode(false);
      setForgotStep('request');
      setAuthMode('login');
      setAuthNotice('Password reset! Sign in with your new password.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setAuthLoading(false);
    }
  }

  if (!sessionChecked) {
    return (
      <div
        aria-busy="true"
        className="flex min-h-dvh items-center justify-center bg-[#f4f4f5] dark:bg-zinc-950"
      >
        <Loader2 className="h-5 w-5 animate-spin text-zinc-400 dark:text-zinc-500" />
      </div>
    );
  }

  if (!session) {
    const loginBgUrl = isSafeLoginBackgroundUrl(publicConfig?.loginBackgroundUrl)
      ? publicConfig.loginBackgroundUrl
      : null;
    const isBootstrap = publicConfig?.bootstrapRequired === true;

    return (
      <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#f4f4f5] pb-[calc(1.5rem+var(--lo-safe-bottom,0px))] pl-[calc(1rem+var(--lo-safe-left,0px))] pr-[calc(1rem+var(--lo-safe-right,0px))] pt-[calc(1.5rem+var(--lo-safe-top,0px))] dark:bg-zinc-950">
        {loginBgUrl ? (
          <>
            <img
              src={loginBgUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-black/15 to-black/40 dark:from-zinc-950/55 dark:via-zinc-950/45 dark:to-zinc-950/70" />
          </>
        ) : (
          <>
            <div className="lo-orb-drift pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-zinc-300/40 blur-3xl dark:bg-zinc-800/30" />
            <div className="lo-orb-drift pointer-events-none absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-zinc-200/60 blur-3xl dark:bg-zinc-800/20" />
          </>
        )}

        {removedToast && (
          <div
            role="status"
            aria-live="assertive"
            className="lo-feedback-in fixed inset-x-4 top-[calc(1.25rem+var(--lo-safe-top,0px))] z-50 mx-auto flex max-w-md items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/95 px-4 py-3 text-xs text-rose-800 shadow-[0_14px_32px_rgba(190,18,60,0.16)] backdrop-blur-md dark:border-rose-500/30 dark:bg-rose-950/95 dark:text-rose-200"
          >
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="font-semibold text-rose-950 dark:text-rose-100">Account Removed</p>
              <p className="mt-0.5 leading-relaxed text-rose-700 dark:text-rose-300">
                {removedToast}
              </p>
            </div>
          </div>
        )}

        <div className="lo-float-in relative w-full max-w-md rounded-xl border border-white/80 bg-white/90 p-8 shadow-[0_24px_60px_rgba(15,23,42,0.09)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95 dark:shadow-[0_24px_60px_rgba(0,0,0,0.5)]">
          <div className="mb-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950">
                <BrandMark className="h-6 w-6" />
              </span>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
                  LovedOnes
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Private group map &amp; check-ins
                </p>
              </div>
            </div>
            <button
              type="button"
              title={`Theme: ${mapThemePreference === 'system' ? 'Auto' : mapThemePreference === 'dark' ? 'Dark' : 'Light'}`}
              onClick={() =>
                handleChangeMapTheme(
                  mapThemePreference === 'system'
                    ? 'dark'
                    : mapThemePreference === 'dark'
                      ? 'light'
                      : 'system',
                )
              }
              className="lo-press rounded-lg border border-zinc-200 bg-white p-2 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {resolvedMapTheme === 'dark' ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </button>
          </div>

          {forgotMode ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                  Recover forgotten password
                </h2>
                {emailRecoveryAvailable !== false && (
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Enter your account email or verified backup email to receive a 6-digit reset code.
                  </p>
                )}
              </div>

              {checkingForgotStatus && emailRecoveryAvailable === null ? (
                <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-3 text-xs text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Checking password recovery options...</span>
                </div>
              ) : emailRecoveryAvailable === false ? (
                <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs leading-relaxed text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200">
                  <p className="font-semibold text-zinc-950 dark:text-zinc-50">
                    Email password reset is unavailable
                  </p>
                  <p className="text-zinc-600 dark:text-zinc-300">
                    SMTP email delivery is not configured on this server. Please contact your Host
                    Admin to help recover your account.
                  </p>
                </div>
              ) : forgotStep === 'request' ? (
                <form onSubmit={handleForgotPasswordRequest} className="space-y-3.5">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    Account or Verified Backup Email
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      placeholder="you@example.com"
                    />
                  </label>

                  {authError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
                      {authError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="lo-press relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-zinc-900 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-80 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {authLoading && (
                      <>
                        <span className="lo-progress-bar absolute inset-y-0 left-0 w-1/3 bg-white/15 dark:bg-zinc-950/15" />
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </>
                    )}
                    <span>{authLoading ? 'Sending code...' : 'Send Reset Code'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleForgotPasswordReset} className="space-y-3">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    6-Digit Reset Code
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={forgotCode}
                      onChange={(e) => setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 font-mono text-sm tracking-widest text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      placeholder="123456"
                    />
                  </label>

                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    New Password
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotNewPassword}
                      onChange={(e) => setForgotNewPassword(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      placeholder="Minimum 8 characters"
                    />
                  </label>

                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    Confirm New Password
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={forgotConfirmPassword}
                      onChange={(e) => setForgotConfirmPassword(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      placeholder="Repeat new password"
                    />
                  </label>

                  {authNotice && (
                    <div className="rounded-lg border border-zinc-200 bg-zinc-100 px-3.5 py-2.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                      {authNotice}
                    </div>
                  )}

                  {authError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
                      {authError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="lo-press relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-zinc-900 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-80 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {authLoading && (
                      <>
                        <span className="lo-progress-bar absolute inset-y-0 left-0 w-1/3 bg-white/15 dark:bg-zinc-950/15" />
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </>
                    )}
                    <span>{authLoading ? 'Resetting password...' : 'Reset Password'}</span>
                  </button>
                </form>
              )}

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(false);
                    setForgotStep('request');
                    setAuthError(null);
                    setAuthNotice(null);
                  }}
                  className="font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Back to sign in
                </button>
                {forgotStep === 'reset' && (
                  <button
                    type="button"
                    onClick={() => {
                      setForgotStep('request');
                      setAuthError(null);
                    }}
                    className="font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    Use another email / resend
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-5 flex rounded-lg bg-slate-100 p-1 text-xs font-medium dark:bg-zinc-800">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError(null);
                    setAuthNotice(null);
                  }}
                  className={`flex-1 rounded-md py-2 transition ${
                    authMode === 'login'
                      ? 'bg-zinc-900 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError(null);
                    setAuthNotice(null);
                  }}
                  className={`flex-1 rounded-md py-2 transition ${
                    authMode === 'register'
                      ? 'bg-zinc-900 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  {isBootstrap ? 'Create account' : 'Request account'}
                </button>
              </div>

              {pendingRequest && (
                <div
                  className={`mb-4 rounded-xl border p-4 text-xs ${
                    pendingRequest.status === 'APPROVED'
                      ? 'border-emerald-200 bg-emerald-50/90 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/60 dark:text-emerald-200'
                      : pendingRequest.status === 'DENIED'
                        ? 'border-rose-200 bg-rose-50/90 text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-200'
                        : 'border-amber-200 bg-amber-50/90 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200'
                  }`}
                >
                  {pendingRequest.status === 'PENDING' ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <Clock className="h-4 w-4 shrink-0" />
                        <span>Waiting for Host Admin Approval</span>
                      </div>
                      <p className="leading-relaxed opacity-90">
                        Your account request for{' '}
                        <span className="font-semibold">{pendingRequest.username}</span> (
                        {pendingRequest.email}) has been sent. You can sign in as soon as the Host
                        Admin accepts it.
                      </p>
                      <div className="flex items-center justify-between pt-1 font-mono text-[11px] opacity-80">
                        <span>
                          Expires in {formatCountdownRemaining(pendingRequest.expiresAt, pendingNowMs)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Checking...
                        </span>
                      </div>
                    </div>
                  ) : pendingRequest.status === 'APPROVED' ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>Account Approved!</span>
                      </div>
                      <p className="leading-relaxed opacity-90">
                        Your account ({pendingRequest.email}) has been accepted by the Host Admin.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(pendingRequest.email);
                          setAuthMode('login');
                          setPendingRequest(null);
                        }}
                        className="lo-press rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400"
                      >
                        Sign in now
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="font-semibold">
                          {pendingRequest.status === 'DENIED'
                            ? 'Account Request Declined'
                            : 'Account Request Expired'}
                        </div>
                        <p className="opacity-90">
                          {pendingRequest.status === 'DENIED'
                            ? 'Your account request was declined by the Host Admin.'
                            : 'Your previous account request expired after 24 hours. You may submit a new request.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingRequest(null)}
                        className="rounded p-1 opacity-75 hover:opacity-100"
                        aria-label="Dismiss status"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {authMode === 'register' && !isBootstrap && !pendingRequest && (
                <div className="mb-3.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] leading-relaxed text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300">
                  New accounts require Host Admin approval before you can sign in.
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {authMode === 'login' ? 'Email or Username' : 'Email'}
                  <input
                    type={authMode === 'login' ? 'text' : 'email'}
                    autoComplete={authMode === 'login' ? 'username' : 'email'}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                    placeholder={authMode === 'login' ? 'you@example.com or alex' : 'you@example.com'}
                  />
                </label>

                {authMode === 'register' && (
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    Username
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      placeholder="Alex"
                    />
                  </label>
                )}

                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  Password
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                    placeholder="••••••••"
                  />
                </label>

                {authNotice && (
                  <div className="rounded-lg border border-zinc-200 bg-zinc-100 px-3.5 py-2.5 text-xs font-medium text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100">
                    {authNotice}
                  </div>
                )}

                {authError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
                    {authError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="lo-press relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-zinc-900 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-80 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                    {authLoading && (
                      <>
                        <span className="lo-progress-bar absolute inset-y-0 left-0 w-1/3 bg-white/15 dark:bg-zinc-950/15" />
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </>
                    )}
                  <span>
                    {authLoading
                      ? authMode === 'login'
                        ? 'Signing in...'
                        : isBootstrap
                          ? 'Creating account...'
                          : 'Sending request...'
                      : authMode === 'login'
                        ? 'Continue'
                        : isBootstrap
                          ? 'Create Host Admin account'
                          : 'Request account'}
                  </span>
                </button>

                {authMode === 'login' && (
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => void openForgotPasswordMode()}
                      className="text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
              </form>
            </>
          )}

          <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            {preAuthInvite ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                    Joining: {preAuthInvite.groupName}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Role {preAuthInvite.assignedRole} on {authMode === 'register' ? 'registration' : 'sign in'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreAuthInvite(null)}
                  className="rounded-full p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                  title="Remove invite"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPreAuthQrOpen(true)}
                className="lo-press flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-200 bg-white py-2.5 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-50 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700 dark:hover:text-white"
              >
                <QrCode className="h-3.5 w-3.5" />
                Have an invite QR or link? Scan or paste
              </button>
            )}
          </div>

          <p className="mt-3 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
            {isBootstrap
              ? 'First registered account automatically becomes Host Admin.'
              : 'New accounts are activated after Host Admin approval.'}
          </p>
        </div>

        <QrJoinModal
          open={preAuthQrOpen}
          mode="pre-auth"
          onClose={() => setPreAuthQrOpen(false)}
          onBindPreAuthInvite={(preview) => setPreAuthInvite(preview)}
        />
      </div>
    );
  }

  return (
    <div
      data-map-theme={resolvedMapTheme}
      className={`lo-app-shell relative w-full overflow-hidden transition-colors duration-300 ${
        resolvedMapTheme === 'dark' ? 'bg-[#0c141d]' : 'bg-[#cfe3ee]'
      }`}
    >
      {/* Full-bleed Map Canvas */}
      <MapCanvas
        locations={
          mapViewMode === 'places' || (mapViewMode === 'trails' && timelapseFrame !== null)
            ? []
            : locations
        }
        places={places}
        trails={trails}
        matchedTrails={matchedTrails}
        trailMode={trailDisplayMode}
        colorTrailsByActivity={colorTrailsByActivity}
        filterTrailUserId={trailSelectedMemberId}
        timelapseFrame={timelapseFrame}
        focusedTrip={focusedTrip}
        focusedTripNonce={focusedTripNonce}
        fitTrailsNonce={fitTrailsNonce}
        followUserId={timelapseFollowUserId}
        onFollowInterrupted={() => setTimelapseFollowUserId(null)}
        regions={mapRegionsLoaded ? mapRegions : undefined}
        regionsRevision={regionsRevision}
        showTrails={mapViewMode === 'trails'}
        selectedUserId={selectedUserId}
        selectedPlaceId={selectedPlaceId}
        currentUserId={session.user.id}
        currentUserAvatarUrl={session.user.avatarUrl ?? null}
        currentUserHaloColor={session.user.haloColor ?? null}
        currentUserFuzzCircleColor={session.user.fuzzCircleColor ?? null}
        selfLocation={selfLocation}
        focusCoords={focusCoords}
        initialViewport={initialMapViewport}
        fitAllNonce={fitAllNonce}
        zoomAction={zoomAction}
        resetNorthNonce={resetNorthNonce}
        draftPlace={draftPlace}
        pickingPlace={isPickingPlace}
        pickingVideoCoords={pickingVideoCoords}
        locationVideos={mapViewMode === 'trails' ? trailsMoments : locationVideos}
        activeMomentSnippetId={activeMomentSnippet?.id ?? null}
        onSelectLocationVideo={(snippet) => {
          if (!activeGroup) return;
          setActiveVideoModal({ snippet, groupId: activeGroup.id, fromStory: false });
        }}
        labelLanguage={labelLanguage}
        mapTheme={resolvedMapTheme}
        projection={globeSupported ? mapProjection : 'mercator'}
        showTerminator={showTerminator}
        activityColors={activityColors}
        fallbackTrailColor={resolvedFallbackTrailColor}
        placeColors={resolvedPlaceColors}
        onProjectionFallback={(resolved) => {
          if (resolved === 'mercator') {
            setGlobeSupported(false);
            setMapProjection('mercator');
          }
        }}
        onBearingChange={setMapBearing}
        onViewportChange={handleMapViewportChange}
        onMapSelectCoords={(lat, lon) => {
          if (pickingVideoCoords) {
            setPickedVideoCoords({ latitude: lat, longitude: lon });
            setPickingVideoCoords(false);
            setShareVideoOpen(true);
            return;
          }
          if (!isPickingPlace) return;
          setPlaceLat(String(lat));
          setPlaceLon(String(lon));
        }}
      />

      {pickingVideoCoords && (
        <div className="pointer-events-none fixed left-1/2 top-[calc(4.5rem+var(--lo-safe-top,0px))] z-30 -translate-x-1/2">
          <div className="lo-float-in pointer-events-auto flex items-center gap-2 rounded-full border border-zinc-200/90 bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-zinc-900 shadow-lg backdrop-blur-xl dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-100">
            <MapPin className="h-3.5 w-3.5 text-emerald-600" />
            <span>Tap map to set video moment location</span>
            <button
              type="button"
              onClick={() => {
                setPickingVideoCoords(false);
                setShareVideoOpen(true);
              }}
              className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Server Update Reload Banner (when web tab stayed open across a server release) */}
      {webVersionInfo?.updateAvailable &&
        dismissedWebUpdateVersion !== webVersionInfo.serverVersion && (
          <div className="pointer-events-none fixed left-1/2 top-[calc(1rem+var(--lo-safe-top,0px))] z-30 w-[calc(100vw-1.5rem)] max-w-md -translate-x-1/2">
            <div className="lo-float-in pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-zinc-200/85 bg-white/95 px-3.5 py-2.5 shadow-[0_12px_32px_rgba(9,9,11,0.12)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                  Server updated to v{webVersionInfo.serverVersion}
                </p>
                <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                  Reload this tab to load the latest dashboard.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="lo-press rounded-lg bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  Reload
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedWebUpdateVersion(webVersionInfo.serverVersion)}
                  className="rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Calm Missing-Map-Coverage / Download Progress Pill */}
      {(activeMapJob ||
        mapDownloadError ||
        mapDownloadNotice ||
        (uncoveredTarget &&
          dismissedUncoveredKey !== uncoveredTarget.coordKey &&
          (session.user.role === 'HOST_ADMIN' ||
            (allowMemberMapDownloads &&
              featurePolicies.tileDownloadPolicy !== 'disabled' &&
              (featurePolicies.tileDownloadPolicy === 'auto' ||
                !myTileDownloadRequest.hasRequested ||
                myTileDownloadRequest.request?.status === 'PENDING'))))) && (
        <div className="pointer-events-none fixed left-1/2 top-[calc(4rem+var(--lo-safe-top,0px))] z-20 w-[calc(100vw-1.5rem)] max-w-md -translate-x-1/2 lg:top-[calc(1rem+var(--lo-safe-top,0px))]">
          <div className="lo-float-in pointer-events-auto rounded-xl border border-zinc-200/85 bg-white/95 px-3.5 py-2.5 shadow-[0_12px_32px_rgba(9,9,11,0.1)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            {activeMapJob ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  <span className="flex min-w-0 items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-700 dark:text-zinc-300" />
                    <span className="truncate">
                      {activeMapJob.message ?? `Downloading ${activeMapJob.cityName}…`}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    {activeMapJob.progressPct}%
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-zinc-950 transition-all duration-300 dark:bg-zinc-100"
                    style={{ width: `${Math.max(8, activeMapJob.progressPct)}%` }}
                  />
                </div>
              </div>
            ) : mapDownloadNotice ? (
              <div className="flex items-center justify-between gap-2.5 text-xs">
                <span className="min-w-0 flex-1 text-amber-800 dark:text-amber-300">
                  {mapDownloadNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setMapDownloadNotice(null)}
                  className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : mapDownloadError ? (
              <div className="flex items-center justify-between gap-2.5 text-xs">
                <span className="min-w-0 flex-1 text-rose-700 dark:text-rose-400">
                  {mapDownloadError}
                </span>
                {uncoveredTarget && (
                  <button
                    type="button"
                    disabled={mapDownloadBusy}
                    onClick={() =>
                      void handleRequestMapDownload(
                        uncoveredTarget.latitude,
                        uncoveredTarget.longitude,
                      )
                    }
                    className="lo-press shrink-0 rounded-lg bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapDownloadError(null)}
                  className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              uncoveredTarget && (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                    <CloudDownload className="h-4 w-4 shrink-0 text-zinc-900 dark:text-zinc-100" />
                    <span className="truncate">
                      {session.user.role !== 'HOST_ADMIN' &&
                      featurePolicies.tileDownloadPolicy === 'manual' &&
                      myTileDownloadRequest.request?.status === 'PENDING' ? (
                        <>Tile download request pending Host Admin approval</>
                      ) : (
                        <>
                          No map tiles cached for{' '}
                          <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                            {uncoveredTarget.contextLabel}
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {!(
                      session.user.role !== 'HOST_ADMIN' &&
                      featurePolicies.tileDownloadPolicy === 'manual' &&
                      myTileDownloadRequest.request?.status === 'PENDING'
                    ) && (
                      <button
                        type="button"
                        disabled={mapDownloadBusy}
                        onClick={() =>
                          void handleRequestMapDownload(
                            uncoveredTarget.latitude,
                            uncoveredTarget.longitude,
                          )
                        }
                        className="lo-press rounded-lg bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                      >
                        {mapDownloadBusy
                          ? 'Sending…'
                          : session.user.role !== 'HOST_ADMIN' &&
                              featurePolicies.tileDownloadPolicy === 'manual'
                            ? 'Request city map'
                            : 'Download city map'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDismissedUncoveredKey(uncoveredTarget.coordKey)}
                      aria-label="Dismiss missing map prompt"
                      className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Incoming Alert Toast Notification */}
      {chatToast && (
        <div className="pointer-events-none fixed left-1/2 top-[calc(0.75rem+var(--lo-safe-top,0px))] z-30 w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 sm:top-[calc(1rem+var(--lo-safe-top,0px))]">
          <div className="lo-float-in pointer-events-auto flex items-start gap-2.5 rounded-xl border border-zinc-200/90 bg-white/95 p-3 shadow-[0_14px_38px_rgba(15,23,42,0.16)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            <button
              type="button"
              onClick={() => {
                if (chatToast.tab === 'chat') {
                  openChatTab();
                } else {
                  setGroupPopoverOpen(false);
                  setMenuOpen(false);
                  setRightOpen(true);
                  setInspectorTab(chatToast.tab);
                  setChatToast(null);
                }
              }}
              className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-950 text-xs font-bold text-white dark:bg-zinc-800">
                {isSafeAvatarUrl(chatToast.avatarUrl) ? (
                  <img
                    src={chatToast.avatarUrl}
                    alt={chatToast.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  chatToast.title.slice(0, 1).toUpperCase()
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {chatToast.tab === 'places' ? (
                    <MapPin className="h-3 w-3 shrink-0" />
                  ) : chatToast.tab === 'requests' ? (
                    <Bell className="h-3 w-3 shrink-0" />
                  ) : (
                    <MessageSquare className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">{chatToast.title}</span>
                  <span className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                    · {chatToast.subtitle ?? activeGroup?.name ?? 'Alerts'}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-300">
                  {chatToast.body}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setChatToast(null)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded-md p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Top-Left Calm Capsule & Progressive Disclosure Popovers */}
      <div
        ref={leftDockRef}
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute left-[calc(0.75rem+var(--lo-safe-left,0px))] top-[calc(0.75rem+var(--lo-safe-top,0px))] z-20 flex max-w-[calc(100vw-1.5rem-var(--lo-safe-left,0px)-var(--lo-safe-right,0px))] flex-col gap-2.5 transition-all duration-300 sm:left-[calc(1rem+var(--lo-safe-left,0px))] sm:top-[calc(1rem+var(--lo-safe-top,0px))] sm:w-[276px] md:w-[304px] lg:w-[316px] ${focusFadeClass}`}
      >
        <div className="lo-float-in pointer-events-auto flex items-center justify-between gap-1.5 rounded-xl border border-zinc-200/80 bg-white/95 p-1.5 shadow-[0_8px_28px_rgba(9,9,11,0.08)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setMobileControlsOpen(false);
              setDesktopMapOptionsOpen(false);
              setCloseTrailPopoversNonce((n) => n + 1);
              setGroupPopoverOpen((v) => {
                const next = !v;
                if (next && typeof window !== 'undefined' && window.innerWidth < 640) {
                  setRightOpen(false);
                }
                return next;
              });
            }}
            aria-expanded={groupPopoverOpen}
            title="Switch active group or privacy mode"
            className={`lo-press flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition ${
              groupPopoverOpen
                ? 'bg-zinc-100 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                : 'hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80'
            }`}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <MapPin className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-xs font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                {activeGroup?.name ?? 'LovedOnes'}
              </div>
              <div className="truncate text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                {activeGroup ? activeGroup.myPrivacy : 'Select or join group'}
              </div>
            </div>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-200 dark:text-zinc-400 ${
                groupPopoverOpen ? 'rotate-180 text-zinc-950 dark:text-zinc-100' : ''
              }`}
            />
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {activeGroup && activeGroup.myRole !== 'SPECTATOR' && (
              <button
                type="button"
                onClick={() => {
                  setGroupPopoverOpen(false);
                  setMenuOpen(false);
                  setMobileControlsOpen(false);
                  setDesktopMapOptionsOpen(false);
                  setCloseTrailPopoversNonce((n) => n + 1);
                  setShareVideoOpen(true);
                }}
                title="Share location video moment"
                aria-label="Share location video moment"
                className="lo-press relative rounded-lg p-2 text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
              >
                <Video className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setGroupPopoverOpen(false);
                setMobileControlsOpen(false);
                setDesktopMapOptionsOpen(false);
                setCloseTrailPopoversNonce((n) => n + 1);
                setMenuOpen((v) => {
                  const next = !v;
                  if (next && typeof window !== 'undefined' && window.innerWidth < 640) {
                    setRightOpen(false);
                  }
                  return next;
                });
              }}
              aria-expanded={menuOpen}
              title="Workspace menu (maps, share links, tracker, account)"
              className={`lo-press relative rounded-lg p-2 transition ${
                menuOpen
                  ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50'
              }`}
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </div>

        {groupPopoverOpen && (
          <div className="lo-float-in pointer-events-auto rounded-xl border border-zinc-200/80 bg-white/95 p-3.5 shadow-[0_14px_40px_rgba(9,9,11,0.12)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                <Users className="h-3.5 w-3.5" />
                Groups ({groups.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setGroupPopoverOpen(false);
                    setJoinQrOnboardingPrompt(false);
                    setJoinQrOpen(true);
                  }}
                  className="lo-press flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <QrCode className="h-3 w-3" />
                  Join QR
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewGroupForm((v) => !v)}
                  className="lo-press flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                >
                  <Plus className="h-3 w-3" />
                  New
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setActiveGroupId(g.id)}
                  className={`lo-press rounded-lg px-3 py-1 text-xs font-medium transition ${
                    activeGroup?.id === g.id
                      ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100'
                  }`}
                >
                  {g.name}
                </button>
              ))}
              {groups.length === 0 && (
                <div className="w-full space-y-2 pt-0.5">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Not in a group yet. Scan an invite QR code or create one.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setGroupPopoverOpen(false);
                      setJoinQrOnboardingPrompt(false);
                      setJoinQrOpen(true);
                    }}
                    className="lo-press flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-950 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    Scan or Paste QR Invite
                  </button>
                </div>
              )}
            </div>

            {showNewGroupForm && (
              <form onSubmit={handleCreateGroup} className="mt-2.5 flex gap-1.5">
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Group name..."
                  className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                />
                <button
                  type="submit"
                  disabled={creatingGroup || !newGroupName.trim()}
                  className="lo-press flex items-center justify-center gap-1 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950"
                >
                  {creatingGroup && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>{creatingGroup ? 'Adding...' : 'Add'}</span>
                </button>
              </form>
            )}

            {activeGroup && (
              <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span className="flex items-center gap-1.5 font-medium">
                    Sharing mode
                    {privacySavingMode && (
                      <span className="lo-feedback-in inline-flex items-center gap-1 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        Saving...
                      </span>
                    )}
                    {!privacySavingMode && privacyFeedback && (
                      <span className="lo-feedback-in inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <Check className="h-2.5 w-2.5" />
                        Saved
                      </span>
                    )}
                  </span>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {activeGroup.myRole}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
                  {(['EXACT', 'FUZZED', 'GHOST'] as PrivacyMode[]).map((mode) => {
                    const savingThis = privacySavingMode === mode;
                    const active = activeGroup.myPrivacy === mode || savingThis;
                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={Boolean(privacySavingMode)}
                        onClick={() => void handlePrivacyChange(mode)}
                        className={`lo-press flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-semibold transition disabled:cursor-wait ${
                          active
                            ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                        }`}
                      >
                        {savingThis ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : mode === 'EXACT' ? (
                          <LocateFixed className="h-3 w-3" />
                        ) : mode === 'FUZZED' ? (
                          <Compass className="h-3 w-3" />
                        ) : (
                          <EyeOff className="h-3 w-3" />
                        )}
                        {mode}
                      </button>
                    );
                  })}
                </div>
                {myPrivacyOverrideUntil && Date.parse(myPrivacyOverrideUntil) > Date.now() && (
                  <div className="mt-2 rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-1.5 text-[11px] font-medium text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100">
                    Exact check-in active until{' '}
                    {new Date(myPrivacyOverrideUntil).toLocaleTimeString()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {menuOpen && (
          <div className="lo-float-in pointer-events-auto max-h-[calc(var(--lo-app-height,100dvh)-5.5rem-var(--lo-safe-top,0px)-var(--lo-safe-bottom,0px))] space-y-3 overflow-y-auto rounded-xl border border-zinc-200/80 bg-white/95 p-3.5 shadow-[0_14px_40px_rgba(9,9,11,0.12)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            {/* Offline City Map Regions */}
            <div>
              <button
                type="button"
                onClick={() => setOfflineMapsOpen((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg px-1.5 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <CloudDownload className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Offline City Maps
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {mapRegions.filter((r) => !r.isStub).length}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-zinc-400 transition-transform dark:text-zinc-500 ${
                      offlineMapsOpen ? 'rotate-180 text-zinc-800 dark:text-zinc-200' : ''
                    }`}
                  />
                </span>
              </button>

              {offlineMapsOpen && (
                <div className="mt-2 space-y-1.5 px-1">
                  {!mapRegionsLoaded ? (
                    <LoadingListSkeleton rows={2} variant="compact" label="Loading map regions…" />
                  ) : (
                    <>
                      {mapRegions
                        .filter((r) => !r.isStub)
                        .map((region) => (
                          <button
                            key={region.id}
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              setFocusCoords({
                                latitude: (region.minLat + region.maxLat) / 2,
                                longitude: (region.minLon + region.maxLon) / 2,
                                zoom: 12.5,
                                nonce: Date.now(),
                              });
                            }}
                            className="flex w-full items-center justify-between rounded-lg border border-zinc-100 bg-zinc-50/70 px-2.5 py-1.5 text-left text-[11px] transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800/70 dark:hover:bg-zinc-800"
                          >
                            <span className="min-w-0 truncate font-medium text-zinc-900 dark:text-zinc-100">
                              {region.displayName ?? region.name}
                            </span>
                            <span className="ml-2 shrink-0 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                              {formatBytes(region.sizeBytes)}
                            </span>
                          </button>
                        ))}
                      {mapRegions.filter((r) => !r.isStub).length === 0 && (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Only the empty placeholder tile stub is loaded. Download any city below.
                        </p>
                      )}
                    </>
                  )}
                  {session.user.role !== 'HOST_ADMIN' &&
                  featurePolicies.tileDownloadPolicy === 'disabled' ? (
                    <p className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400">
                      Server map tile downloads are restricted to Host Admins.
                    </p>
                  ) : session.user.role !== 'HOST_ADMIN' &&
                    featurePolicies.tileDownloadPolicy === 'manual' &&
                    myTileDownloadRequest.hasRequested ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-300">
                      {myTileDownloadRequest.request?.status === 'PENDING'
                        ? 'Your manual tile download request is pending Host Admin approval.'
                        : 'Manual tile request limit reached (1 per member).'}
                    </p>
                  ) : (
                    (allowMemberMapDownloads || session.user.role === 'HOST_ADMIN') &&
                    (selfLocation || mapViewport) && (
                      <button
                        type="button"
                        disabled={mapDownloadBusy || Boolean(activeMapJob)}
                        onClick={() => {
                          const target = mapViewport ?? selfLocation!;
                          setMenuOpen(false);
                          void handleRequestMapDownload(target.latitude, target.longitude);
                        }}
                        className="lo-press mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                      >
                        <CloudDownload className="h-3.5 w-3.5" />
                        {activeMapJob
                          ? 'Download in progress…'
                          : session.user.role !== 'HOST_ADMIN' &&
                              featurePolicies.tileDownloadPolicy === 'manual'
                            ? 'Request map for current view (Admin approval)'
                            : 'Download map for current view'}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Guest Share Links (Temporary Meetup Links) */}
            <div className="border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  const opening = !shareLinksOpen;
                  setShareLinksOpen(opening);
                  if (opening && session) {
                    if (!shareLinksLoaded) {
                      setShareLinksLoading(true);
                    }
                    void apiListShareLinks(session.accessToken)
                      .then((list) => {
                        setShareLinks(list);
                        setShareLinksLoaded(true);
                      })
                      .catch(() => {})
                      .finally(() => setShareLinksLoading(false));
                  }
                }}
                className="flex w-full items-center justify-between rounded-lg px-1.5 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <Share2 className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Guest Share Links
                </span>
                <span className="flex items-center gap-1.5">
                  {!featurePolicies.shareLinksEnabled && (
                    <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      Disabled
                    </span>
                  )}
                  {shareLinks.length > 0 && (
                    <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950">
                      {shareLinks.length}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-zinc-400 transition-transform dark:text-zinc-500 ${
                      shareLinksOpen ? 'rotate-180 text-zinc-800 dark:text-zinc-200' : ''
                    }`}
                  />
                </span>
              </button>

              {shareLinksOpen && (
                <div className="mt-2 space-y-2.5 px-1">
                  {!featurePolicies.shareLinksEnabled ? (
                    <p className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-2 text-[11px] leading-snug text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400">
                      Creating new public share links is disabled by the Host Admin.
                    </p>
                  ) : (
                    <>
                      <p className="text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                        Share an isolated link with people outside your group. Only participants on
                        the same link see each other.
                      </p>
                      <input
                        type="text"
                        maxLength={80}
                        value={shareLabelInput}
                        onChange={(e) => setShareLabelInput(e.target.value)}
                        placeholder="Label (optional, e.g. Meetup)"
                        className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      />
                      <label className="flex items-center gap-2 text-[11px] text-zinc-700 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={shareAllowMutual}
                          onChange={(e) => setShareAllowMutual(e.target.checked)}
                          className="rounded border-zinc-300 dark:border-zinc-600 dark:bg-zinc-800"
                        />
                        Allow guests on this link to share back
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={shareDurationMinutes}
                          onChange={(e) => setShareDurationMinutes(Number(e.target.value))}
                          className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-800 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                        >
                          <option value={15}>15 min</option>
                          <option value={60}>1 hour</option>
                          <option value={240}>4 hours</option>
                          <option value={1440}>24 hours</option>
                        </select>
                        <button
                          type="button"
                          disabled={shareLinkBusy || !activeGroup || activeGroup.myRole === 'SPECTATOR'}
                          onClick={() => void handleCreateShareLink()}
                          className="lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                        >
                          {shareLinkBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                          Create Link
                        </button>
                      </div>
                    </>
                  )}
                  {shareLinkError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">{shareLinkError}</p>
                  )}
                  {shareLinksLoading && shareLinks.length === 0 ? (
                    <LoadingListSkeleton rows={2} variant="compact" label="Loading share links…" />
                  ) : shareLinks.length === 0 && shareLinksLoaded ? (
                    <p className="py-1 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
                      No active share links yet.
                    </p>
                  ) : null}
                  {shareLinks.length > 0 && (
                    <div className="space-y-1.5">
                      {shareLinks.map((item) => {
                        const resolvedUrl =
                          typeof window !== 'undefined'
                            ? `${window.location.origin}/share/${item.token}`
                            : item.shareUrl;
                        return (
                          <div
                            key={item.token}
                            className="space-y-1.5 rounded-lg border border-zinc-200/80 bg-zinc-50 p-2 text-[10px] dark:border-zinc-700 dark:bg-zinc-800/80"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                                {item.label ?? `${item.groupName} Share`}
                              </span>
                              <span className="shrink-0 text-zinc-500 dark:text-zinc-400">
                                {item.allowGuestSharing
                                  ? `${item.activeGuestCount} guest${item.activeGuestCount === 1 ? '' : 's'}`
                                  : 'View-only'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <input
                                readOnly
                                value={resolvedUrl}
                                className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2 py-1 font-mono text-[10px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                              />
                              <button
                                type="button"
                                onClick={() => handleCopyText(`share:${item.token}`, resolvedUrl)}
                                className="shrink-0 rounded-md border border-zinc-200 bg-white px-2 py-1 font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700"
                              >
                                {copiedField === `share:${item.token}` ? 'Copied' : 'Copy'}
                              </button>
                              <Link
                                href={`/share/${item.token}`}
                                target="_blank"
                                className="shrink-0 rounded-md border border-zinc-200 bg-white px-2 py-1 font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700"
                              >
                                Open
                              </Link>
                              <button
                                type="button"
                                disabled={shareLinkBusy}
                                onClick={() => void handleRevokeShareLink(item.token)}
                                title="Revoke share link"
                                className="shrink-0 rounded-md border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-400 dark:hover:bg-rose-950"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* HTTP Tracker Token */}
            <div className="border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setTrackerOpen((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg px-1.5 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <KeyRound className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  HTTP Tracker Token
                </span>
                <span className="flex items-center gap-1.5">
                  {!featurePolicies.trackerTokensEnabled && (
                    <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      Disabled
                    </span>
                  )}
                  {trackerActive && (
                    <span className="rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100">
                      {Math.max(1, Math.ceil(trackerTtlSeconds / 86400))}d left
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-zinc-400 transition-transform dark:text-zinc-500 ${
                      trackerOpen ? 'rotate-180 text-zinc-800 dark:text-zinc-200' : ''
                    }`}
                  />
                </span>
              </button>

              {trackerOpen && (
                <div className="mt-2 space-y-2.5 px-1">
                  {!featurePolicies.trackerTokensEnabled && (
                    <p className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-2 text-[11px] leading-snug text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400">
                      Issuing new HTTP tracker tokens is disabled by the Host Admin.
                    </p>
                  )}
                  <div className="flex items-center gap-1.5">
                    {featurePolicies.trackerTokensEnabled && (
                      <>
                        <select
                          value={trackerDays}
                          onChange={(e) => setTrackerDays(Number(e.target.value))}
                          className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-800 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                        >
                          <option value={7}>7 days</option>
                          <option value={30}>30 days</option>
                          <option value={90}>90 days</option>
                          <option value={365}>1 year</option>
                        </select>
                        <button
                          type="button"
                          disabled={trackerLoading}
                          onClick={() => void handleGenerateTrackerToken()}
                          className="lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                        >
                          {trackerLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span>
                            {trackerLoading
                              ? 'Saving...'
                              : trackerActive
                                ? 'Rotate'
                                : 'Generate'}
                          </span>
                        </button>
                      </>
                    )}
                    {trackerActive && (
                      <button
                        type="button"
                        disabled={trackerLoading}
                        onClick={() => void handleRevokeTrackerToken()}
                        title="Revoke token"
                        className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-400 dark:hover:bg-rose-950"
                      >
                        {trackerLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                  {trackerFeedback && (
                    <div className="lo-feedback-in flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <Check className="h-3 w-3" />
                      {trackerFeedback}
                    </div>
                  )}

                  {trackerIssued && (
                    <div className="space-y-1.5 rounded-lg border border-zinc-200/70 bg-zinc-50 p-2.5 text-[10px] dark:border-zinc-700 dark:bg-zinc-800/80">
                      {(
                        [
                          ['owntracks', 'OwnTracks URL', trackerIssued.owntracksUrl],
                          ['overland', 'Overland URL', trackerIssued.overlandUrl],
                          ['token', 'Token', trackerIssued.token],
                        ] as const
                      ).map(([key, label, val]) => (
                        <div key={key}>
                          <div className="font-medium text-zinc-500 dark:text-zinc-400">{label}</div>
                          <div className="mt-0.5 flex items-center gap-1">
                            <input
                              readOnly
                              value={val}
                              className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1 font-mono text-[10px] text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                            />
                            <button
                              type="button"
                              onClick={() => handleCopyText(key, val)}
                              className="shrink-0 rounded-md border border-zinc-200 bg-white p-1.5 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700"
                            >
                              {copiedField === key ? (
                                <Check className="h-3 w-3 text-zinc-950 dark:text-zinc-100" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Install App & Background Push Alerts (PWA) */}
            <div className="space-y-2 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <Smartphone className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  App &amp; Push Alerts
                </span>
                {isStandalonePwa && (
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    Installed
                  </span>
                )}
              </div>

              {installPromptEvent && !isStandalonePwa && (
                <button
                  type="button"
                  onClick={() => void handleInstallPwa()}
                  className="lo-press flex w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[11px] font-semibold text-zinc-900 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Install LovedOnes App
                </button>
              )}

              {needsIosInstallForPush && (
                <p className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-2 text-[11px] leading-snug text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  On iOS Safari, tap <span className="font-semibold text-zinc-900 dark:text-zinc-100">Share</span> →{' '}
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">Add to Home Screen</span> to unlock
                  background push alerts.
                </p>
              )}

              {pushSupported && !needsIosInstallForPush && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleToggleWebPush()}
                    className={`lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                      pushSubscribed
                        ? 'border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                        : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200'
                    }`}
                  >
                    {pushBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : pushSubscribed ? (
                      <BellOff className="h-3 w-3" />
                    ) : (
                      <Bell className="h-3 w-3" />
                    )}
                    {pushSubscribed ? 'Disable Push' : 'Enable Push Alerts'}
                  </button>
                  {pushSubscribed && (
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void handleTestWebPush()}
                      className="lo-press rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      Test
                    </button>
                  )}
                </div>
              )}

              {!pushSupported && !needsIosInstallForPush && (
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Push alerts require HTTPS and Service Worker support.
                </p>
              )}

              {pushError && (
                <p className="lo-feedback-in text-[11px] text-rose-600 dark:text-rose-400">
                  {pushError}
                </p>
              )}
              {pushFeedback && (
                <p className="lo-feedback-in flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Check className="h-3 w-3" />
                  {pushFeedback}
                </p>
              )}
            </div>

            {/* Account, Host Admin & Sign Out */}
            <div className="space-y-1 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setAccountSettingsOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-950 text-[10px] font-bold text-white dark:bg-zinc-800">
                    {isSafeAvatarUrl(session.user.avatarUrl) ? (
                      <img
                        src={session.user.avatarUrl}
                        alt={session.user.username}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      session.user.username.slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    Account Settings
                    <span className="ml-1.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                      @{session.user.username}
                    </span>
                  </span>
                </span>
                <Settings className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setCustomizeTab('interface');
                  setCustomizeOpen(true);
                  void playSoundCue('ui_open');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <Palette className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Personalized Theme &amp; Activity
                </span>
                <span
                  className="h-3 w-3 rounded-full border border-white/70 shadow-sm dark:border-zinc-700"
                  style={{ backgroundColor: resolvedInterfaceTokens.accentBg }}
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  void sharedAudioEngine.unlock();
                  setMenuOpen(false);
                  setSoundsOpen(true);
                  void playSoundCue('ui_open');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  <Volume2 className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Sounds &amp; Volume
                </span>
                <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500">
                  {soundPrefs.muted ? 'Muted' : `${Math.round(soundPrefs.volume * 100)}%`}
                </span>
              </button>

              {session.user.role === 'HOST_ADMIN' && (
                <>
                  <Link
                    href="/admin"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  >
                    <span className="flex items-center gap-2">
                      <Activity className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                      System Telemetry
                    </span>
                  </Link>
                  <Link
                    href="/admin/invites"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  >
                    <span className="flex items-center gap-2">
                      <QrCode className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                      QR Invites
                    </span>
                  </Link>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  handleSignOut();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <LogOut className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Top-Right Single Inspector Toggle & Floating Tabbed Inspector */}
      <div
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute bottom-[calc(4.25rem+var(--lo-safe-bottom,0px))] left-[calc(0.75rem+var(--lo-safe-left,0px))] right-[calc(0.75rem+var(--lo-safe-right,0px))] flex flex-col items-end gap-2.5 transition-all duration-300 sm:bottom-auto sm:left-auto sm:right-[calc(1rem+var(--lo-safe-right,0px))] sm:top-[calc(1rem+var(--lo-safe-top,0px))] sm:w-[316px] md:w-[340px] lg:w-[350px] ${
          rightOpen ? 'z-30' : 'z-20'
        } ${focusFadeClass}`}
      >
        <div className="lo-float-in pointer-events-auto hidden items-center sm:flex">
          <button
            type="button"
            onClick={() => {
              setGroupPopoverOpen(false);
              setMenuOpen(false);
              setRightOpen((v) => !v);
            }}
            aria-expanded={rightOpen}
            title="Toggle group inspector (People, Chat, Places, Ask)"
            className={`lo-press relative flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium shadow-[0_8px_24px_rgba(9,9,11,0.08)] backdrop-blur-xl transition ${
              rightOpen
                ? 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200'
                : 'border border-zinc-200/80 bg-white/95 text-zinc-800 hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:hover:text-white'
            }`}
          >
            <PanelRight className="h-4 w-4" />
            <span>Inspector</span>
            {!rightOpen && unreadChatCount + pendingIncomingCount > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-zinc-950 px-1.5 text-[10px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
                {unreadChatCount + pendingIncomingCount > 9
                  ? '9+'
                  : unreadChatCount + pendingIncomingCount}
              </span>
            )}
          </button>
        </div>

        {rightOpen && (
          <div className="lo-float-in pointer-events-auto flex max-h-[min(56dvh,calc(var(--lo-app-height,100dvh)-9.5rem-var(--lo-safe-top,0px)-var(--lo-safe-bottom,0px)))] w-full flex-col overflow-hidden rounded-xl border border-zinc-200/80 bg-white/95 shadow-[0_16px_44px_rgba(9,9,11,0.14)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95 sm:max-h-[min(calc(var(--lo-app-height,100dvh)-5.5rem-var(--lo-safe-top,0px)-var(--lo-safe-bottom,0px)),max(13rem,calc(var(--lo-app-height,100dvh)-18rem-var(--lo-safe-top,0px)-var(--lo-safe-bottom,0px))))]">
            {/* Segmented Pill Tabs */}
            <div className="border-b border-zinc-100 p-2 dark:border-zinc-800">
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-zinc-100 p-1 text-[11px] font-semibold dark:bg-zinc-800">
                {(
                  [
                    [
                      'people',
                      locationsLoading && locations.length === 0
                        ? 'People (…)'
                        : `People (${locations.length})`,
                    ],
                    ['chat', unreadChatCount > 0 ? `Chat (${unreadChatCount})` : 'Chat'],
                    ['places', `Places`],
                    ['requests', pendingIncomingCount > 0 ? `Ask (${pendingIncomingCount})` : 'Ask'],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      void playSoundCue('ui_select');
                      if (tab === 'chat') {
                        openChatTab();
                      } else {
                        setInspectorTab(tab);
                      }
                    }}
                    className={`lo-press rounded-md py-1.5 transition ${
                      inspectorTab === tab
                        ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* People Tab */}
            {inspectorTab === 'people' && (
              <div key="tab-people" className="lo-tab-enter flex-1 space-y-1.5 overflow-y-auto p-3">
                {locations.map((loc) => {
                  const externalMaps = buildExternalMapsUrls({
                    latitude: loc.latitude,
                    longitude: loc.longitude,
                    label: loc.isFuzzed ? `${loc.username} (~1km)` : loc.username,
                    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                  });
                  const insidePlace =
                    !loc.isFuzzed && places.length > 0
                      ? places.reduce<{ name: string; dist: number } | null>((best, p) => {
                          const d = haversineMeters(
                            loc.latitude,
                            loc.longitude,
                            p.latitude,
                            p.longitude,
                          );
                          if (d <= p.radiusMeters && (!best || d < best.dist)) {
                            return { name: p.name, dist: d };
                          }
                          return best;
                        }, null)
                      : null;
                  const presence = resolveMemberPresenceStatus({
                    recordedAt: loc.recordedAt,
                    lastHeartbeatAt: loc.lastHeartbeatAt,
                    trackingState: loc.trackingState,
                    isFuzzed: loc.isFuzzed,
                    insidePlaceName: insidePlace?.name ?? null,
                  });
                  return (
                    <div
                      key={loc.userId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50/75 px-3 py-2.5 transition hover:border-zinc-200 hover:bg-white dark:border-zinc-800 dark:bg-zinc-800/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedUserId(loc.userId)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-950 text-xs font-bold text-white dark:bg-zinc-700">
                          {isSafeAvatarUrl(loc.avatarUrl) ? (
                            <img
                              src={loc.avatarUrl}
                              alt={loc.username}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            loc.username.slice(0, 1).toUpperCase()
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                            {loc.username}
                          </div>
                          <div className="flex items-center gap-1.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                            <span
                              className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                                presence.isOnline
                                  ? 'bg-emerald-500'
                                  : 'bg-zinc-400 dark:bg-zinc-500'
                              }`}
                            />
                            <span className="truncate">{presence.shortText}</span>
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            loc.isFuzzed
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                              : 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                          }`}
                        >
                          {loc.privacyMode}
                        </span>
                        <a
                          href={externalMaps.primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Open ${loc.username} in ${externalMaps.appLabel}`}
                          aria-label={`Open ${loc.username} in default maps`}
                          className="lo-press flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700 dark:hover:text-white"
                        >
                          <Navigation className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
                {locationsLoading && locations.length > 0 && (
                  <div className="flex justify-center py-1">
                    <LoadingInlineBadge label="Refreshing members…" />
                  </div>
                )}
                {locationsLoading && locations.length === 0 && (
                  <LoadingListSkeleton
                    rows={3}
                    variant="people"
                    label="Loading group members…"
                  />
                )}
                {!locationsLoading && locations.length === 0 && (
                  <div className="py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
                    No active pins in this group yet.
                  </div>
                )}
              </div>
            )}

            {/* Chat Tab */}
            {inspectorTab === 'chat' && (
              <div
                key="tab-chat"
                onDragOver={(e) => {
                  if (e.dataTransfer?.types.includes('Files')) {
                    e.preventDefault();
                    setChatDragOver(true);
                  }
                }}
                onDragLeave={() => setChatDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setChatDragOver(false);
                  if (e.dataTransfer?.files?.length) {
                    void uploadFilesToChat(e.dataTransfer.files);
                  }
                }}
                className={`lo-tab-enter relative flex min-h-[260px] flex-1 flex-col overflow-hidden ${
                  chatDragOver ? 'ring-2 ring-inset ring-emerald-500/70' : ''
                }`}
              >
                {chatDragOver && (
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-white/85 text-xs font-semibold text-zinc-900 backdrop-blur-sm dark:bg-zinc-900/85 dark:text-zinc-100">
                    Drop photos, audio, video, or files to attach
                  </div>
                )}
                <div className="flex items-center justify-between border-b border-zinc-100 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  <button
                    type="button"
                    onClick={handleToggleChatAlerts}
                    className="lo-press flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    title={chatAlertsEnabled ? 'Mute sound and notification alerts' : 'Unmute sound and notification alerts'}
                  >
                    {chatAlertsEnabled ? (
                      <Bell className="h-3 w-3 text-zinc-950 dark:text-zinc-100" />
                    ) : (
                      <BellOff className="h-3 w-3 text-zinc-400 dark:text-zinc-500" />
                    )}
                    {chatAlertsEnabled ? 'Alerts on' : 'Muted'}
                  </button>
                  {browserNotifyPermission === 'default' && (
                    <button
                      type="button"
                      onClick={() => void handleEnableBrowserNotifications()}
                      className="lo-press rounded-md bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      Enable notification alerts
                    </button>
                  )}
                  {browserNotifyPermission === 'granted' && (
                    <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                      Notification alerts ready
                    </span>
                  )}
                  {browserNotifyPermission === 'denied' && (
                    <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                      Notifications blocked
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto p-3">
                  {messages.map((m) => {
                    if (m.kind === 'system_place_created') {
                      const placeMeta = m.metadata;
                      return (
                        <div key={m.id} className="my-1 flex justify-center">
                          <button
                            type="button"
                            onClick={() => {
                              if (placeMeta?.placeId) {
                                setSelectedPlaceId(placeMeta.placeId);
                              }
                              if (
                                typeof placeMeta?.latitude === 'number' &&
                                typeof placeMeta?.longitude === 'number'
                              ) {
                                setFocusCoords({
                                  latitude: placeMeta.latitude,
                                  longitude: placeMeta.longitude,
                                  zoom: 15,
                                  nonce: Date.now(),
                                });
                              }
                              setInspectorTab('places');
                            }}
                            className="lo-press inline-flex max-w-[92%] items-center gap-1.5 rounded-full border border-zinc-200/80 bg-zinc-50 px-3 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          >
                            <MapPin className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            <span className="truncate">{m.content}</span>
                            <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                              · {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </button>
                        </div>
                      );
                    }

                    const mine = m.senderId === session.user.id;
                    const atts = m.attachments ?? [];
                    const standaloneAtts = atts.filter(
                      (att) =>
                        att.kind === 'image' ||
                        att.kind === 'video' ||
                        att.kind === 'audio',
                    );
                    const bubbleAtts = atts.filter(
                      (att) =>
                        att.kind !== 'image' &&
                        att.kind !== 'video' &&
                        att.kind !== 'audio',
                    );
                    const receipt = mine
                      ? resolveMessageDeliveryStatus(m, readCursors, session.user.id, chatMessagesById)
                      : null;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}
                      >
                        <div className="text-[10px] text-zinc-400 dark:text-zinc-500">
                          {m.senderUsername} · {new Date(m.createdAt).toLocaleTimeString()}
                        </div>
                        {standaloneAtts.length > 0 && (
                          <div className={`flex max-w-[88%] flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}>
                            {standaloneAtts.map((att) => {
                              const url = getChatAttachmentUrl(m.groupId, att.id);
                              if (att.kind === 'image') {
                                return (
                                  <button
                                    key={att.id}
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({ url, filename: att.originalFilename })
                                    }
                                    className="block overflow-hidden rounded-none border-0 bg-transparent p-0 focus:outline-none"
                                  >
                                    <img
                                      src={url}
                                      alt={att.originalFilename}
                                      loading="lazy"
                                      className="block max-h-40 w-full max-w-[210px] rounded-none object-cover transition hover:opacity-95 sm:max-h-44 sm:max-w-[224px] md:max-h-48 md:max-w-[240px]"
                                    />
                                  </button>
                                );
                              }
                              if (att.kind === 'audio') {
                                const isVoiceMemo = att.originalFilename.startsWith('voice-memo-');
                                const timerLabel = formatAudioTimer(att.durationMs);
                                return (
                                  <div
                                    key={att.id}
                                    className={`flex flex-col gap-0.5 ${mine ? 'items-end' : 'items-start'}`}
                                  >
                                    <div className="flex w-full items-center justify-between gap-2 text-[10px] text-zinc-500 dark:text-zinc-400">
                                      {!isVoiceMemo && (
                                        <span className="truncate font-medium">
                                          {att.originalFilename}
                                        </span>
                                      )}
                                      {(isVoiceMemo ||
                                        (typeof att.durationMs === 'number' && att.durationMs > 0)) && (
                                        <span className={`font-mono ${isVoiceMemo ? 'ml-auto' : ''}`}>
                                          {timerLabel}
                                        </span>
                                      )}
                                    </div>
                                    <audio
                                      controls
                                      preload="metadata"
                                      src={url}
                                      className="block h-8 w-52 max-w-full"
                                    />
                                  </div>
                                );
                              }
                              return (
                                <video
                                  key={att.id}
                                  controls
                                  preload="metadata"
                                  playsInline
                                  src={url}
                                  className="block max-h-40 w-full max-w-[210px] rounded-none bg-transparent sm:max-h-44 sm:max-w-[224px] md:max-h-48 md:max-w-[240px]"
                                />
                              );
                            })}
                          </div>
                        )}
                        {(bubbleAtts.length > 0 || m.content) && (
                          <div
                            className={`max-w-[88%] space-y-2 rounded-lg px-3 py-2 text-xs ${
                              mine
                                ? 'lo-chat-mine bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                                : 'border border-zinc-200/80 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100'
                            }`}
                          >
                            {bubbleAtts.length > 0 && (
                              <div className="space-y-1.5">
                                {bubbleAtts.map((att) => {
                                  const url = getChatAttachmentUrl(m.groupId, att.id);
                                  return (
                                    <a
                                      key={att.id}
                                      href={url}
                                      download={att.originalFilename}
                                      className="flex items-center gap-2 rounded-md bg-black/10 px-2.5 py-1.5 text-[11px] hover:bg-black/15 dark:bg-white/10 dark:hover:bg-white/15"
                                    >
                                      <FileText className="h-3.5 w-3.5 shrink-0" />
                                      <span className="min-w-0 flex-1 truncate font-medium">
                                        {att.originalFilename}
                                      </span>
                                      <span className="shrink-0 font-mono text-[10px] opacity-75">
                                        {formatBytes(att.byteSize)}
                                      </span>
                                      <Download className="h-3 w-3 shrink-0" />
                                    </a>
                                  );
                                })}
                              </div>
                            )}
                            {m.content && <div className="whitespace-pre-wrap break-words">{m.content}</div>}
                          </div>
                        )}
                        {receipt && (
                          <div
                            title={
                              receipt.status === 'read'
                                ? `Read by ${receipt.readers.map((r) => r.username).join(', ')}`
                                : receipt.status
                            }
                            className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-400 dark:text-zinc-500"
                          >
                            {receipt.status === 'sending' && <span>Sending…</span>}
                            {receipt.status === 'failed' && (
                              <span className="text-rose-500">Failed to send</span>
                            )}
                            {receipt.status === 'sent' && (
                              <>
                                <Check className="h-3 w-3" />
                                <span>Sent</span>
                              </>
                            )}
                            {receipt.status === 'read' && (
                              <>
                                <CheckCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                <span>
                                  Read by{' '}
                                  {receipt.readers
                                    .slice(0, 2)
                                    .map((r) => r.username)
                                    .join(', ')}
                                  {receipt.readers.length > 2
                                    ? ` +${receipt.readers.length - 2}`
                                    : ''}
                                </span>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {messagesLoading && messages.length === 0 && (
                    <LoadingListSkeleton
                      rows={3}
                      variant="chat"
                      label="Loading messages…"
                    />
                  )}
                  {!messagesLoading && messages.length === 0 && (
                    <div className="py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
                      No messages yet.
                    </div>
                  )}
                  <div ref={chatBottomRef} />
                </div>

                {(pendingAttachments.length > 0 || uploadingAttachmentCount > 0 || chatAttachmentError) && (
                  <div className="space-y-1.5 border-t border-zinc-100 bg-zinc-50/80 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-900/70">
                    {chatAttachmentError && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">
                        {chatAttachmentError}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {pendingAttachments.map((att) => (
                        <span
                          key={att.id}
                          className="inline-flex max-w-[180px] items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                        >
                          {att.kind === 'image' ? (
                            <ImageIcon className="h-3 w-3 shrink-0" />
                          ) : att.kind === 'audio' ? (
                            <Mic className="h-3 w-3 shrink-0" />
                          ) : att.kind === 'video' ? (
                            <Play className="h-3 w-3 shrink-0" />
                          ) : (
                            <FileText className="h-3 w-3 shrink-0" />
                          )}
                          <span className="truncate">
                            {att.kind === 'audio' && att.originalFilename.startsWith('voice-memo-')
                              ? formatAudioTimer(att.durationMs)
                              : att.originalFilename}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${att.originalFilename}`}
                            onClick={() =>
                              setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                            }
                            className="ml-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                      {uploadingAttachmentCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-zinc-200/70 px-2 py-0.5 text-[10px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Uploading ({uploadingAttachmentCount})…
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleSendChat(e)}
                  className="flex items-center gap-1.5 border-t border-zinc-100 p-2.5 dark:border-zinc-800"
                >
                  <input
                    ref={chatFileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void uploadFilesToChat(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                  {!voiceRecording ? (
                    <>
                      <button
                        type="button"
                        disabled={!activeGroup}
                        onClick={() => chatFileInputRef.current?.click()}
                        title="Attach photo, audio, video, or file"
                        aria-label="Attach photo or file"
                        className="lo-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={!activeGroup}
                        onClick={() => void handleStartVoiceMemo()}
                        title="Record voice memo"
                        aria-label="Record voice memo"
                        className="lo-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                      >
                        <Mic className="h-3.5 w-3.5" />
                      </button>

                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onPaste={(e) => {
                          const files = e.clipboardData?.files;
                          if (files && files.length > 0) {
                            e.preventDefault();
                            void uploadFilesToChat(files);
                          }
                        }}
                        disabled={!activeGroup}
                        placeholder={activeGroup ? 'Message or paste image...' : 'Select a group'}
                        className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                      />
                      <button
                        type="submit"
                        disabled={
                          !activeGroup ||
                          uploadingAttachmentCount > 0 ||
                          (!chatInput.trim() && pendingAttachments.length === 0)
                        }
                        className="lo-press flex h-8 shrink-0 items-center justify-center rounded-lg bg-zinc-950 px-3 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : (
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-300">
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                        <span className="font-mono tabular-nums">{formatAudioTimer(voiceRecordMs)}</span>
                      </div>

                      <div
                        aria-hidden="true"
                        className="flex h-5 min-w-0 flex-1 items-center justify-center gap-[3px] px-1"
                      >
                        {voiceLevels.map((lvl, idx) => (
                          <span
                            key={idx}
                            className="w-[3px] rounded-full bg-rose-500 transition-[height] duration-75 dark:bg-rose-400"
                            style={{ height: `${Math.max(3, Math.round(lvl * 20))}px` }}
                          />
                        ))}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleStopVoiceMemo(false)}
                          title="Stop and attach voice memo"
                          aria-label="Stop and attach voice memo"
                          className="lo-press flex h-6 items-center gap-1 rounded-md bg-rose-600 px-2 text-[10px] font-semibold text-white hover:bg-rose-500"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>Done</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStopVoiceMemo(true)}
                          title="Cancel voice memo"
                          aria-label="Cancel voice memo"
                          className="rounded-md p-1 text-rose-500 hover:bg-rose-100 hover:text-rose-800 dark:hover:bg-rose-900/50 dark:hover:text-rose-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              </div>
            )}

            {/* Places Tab */}
            {inspectorTab === 'places' && (
              <div key="tab-places" className="lo-tab-enter flex-1 space-y-3 overflow-y-auto p-3">
                <form
                  onSubmit={handleCreatePlace}
                  className="space-y-2 rounded-lg border border-zinc-200/70 bg-zinc-50/80 p-2.5 dark:border-zinc-700 dark:bg-zinc-800/70"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                    <span className="flex items-center gap-1 font-medium">
                      <MapPin className="h-3 w-3 text-zinc-950 dark:text-zinc-100" />
                      {draftPlace
                        ? `Pin at ${draftPlace.latitude.toFixed(4)}, ${draftPlace.longitude.toFixed(4)}`
                        : 'Click or tap map to place pin'}
                    </span>
                    {(placeLat || placeLon) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPlaceLat('');
                          setPlaceLon('');
                        }}
                        className="text-[10px] font-semibold text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Share With
                    </label>
                    <select
                      value={placeScopeGroupId}
                      onChange={(e) => setPlaceScopeGroupId(e.target.value)}
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500"
                    >
                      <option value="private">Private (Only me)</option>
                      {groups
                        .filter((g) => g.myRole === 'ADMIN')
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            Group: {g.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={placeName}
                      onChange={(e) => setPlaceName(e.target.value)}
                      placeholder="Home, School, Office..."
                      className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500"
                    />
                    <input
                      type="number"
                      min={25}
                      max={10000}
                      value={placeRadius}
                      onChange={(e) => setPlaceRadius(Number(e.target.value))}
                      title="Radius (m)"
                      className="w-16 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500"
                    />
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={placeLat}
                      onChange={(e) => setPlaceLat(e.target.value)}
                      placeholder="Lat (click map)"
                      className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500"
                    />
                    <input
                      type="text"
                      value={placeLon}
                      onChange={(e) => setPlaceLon(e.target.value)}
                      placeholder="Lon (click map)"
                      className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500"
                    />
                    <button
                      type="submit"
                      disabled={placeBusy}
                      className="lo-press flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1 text-xs font-semibold text-white hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-75 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      {placeBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>{placeBusy ? 'Saving...' : 'Save'}</span>
                    </button>
                  </div>
                  {placeError && (
                    <p className="lo-feedback-in text-[11px] text-rose-600 dark:text-rose-400">
                      {placeError}
                    </p>
                  )}
                  {placeFeedback && (
                    <p className="lo-feedback-in flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <Check className="h-3 w-3" />
                      {placeFeedback}
                    </p>
                  )}
                </form>

                <div className="space-y-1.5">
                  {places.map((p) => {
                    const canDelete = p.isPrivate
                      ? p.createdBy === session?.user.id
                      : activeGroup?.myRole === 'ADMIN';
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-lg border border-zinc-100 bg-zinc-50/75 px-3 py-2 text-xs transition hover:border-zinc-200 hover:bg-white dark:border-zinc-800 dark:bg-zinc-800/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedPlaceId(p.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-semibold text-zinc-950 dark:text-zinc-50">
                              {p.name}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                                p.isPrivate
                                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                                  : 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200'
                              }`}
                            >
                              {p.isPrivate ? 'Private' : p.groupName ?? activeGroup?.name ?? 'Group'}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
                            {p.latitude.toFixed(4)}, {p.longitude.toFixed(4)} ·{' '}
                            {Math.round(p.radiusMeters)}m
                          </div>
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={deletingPlaceId === p.id}
                            onClick={() => void handleDeletePlace(p.id)}
                            title="Delete place"
                            className="ml-2 rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-60 dark:text-zinc-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                          >
                            {deletingPlaceId === p.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-600 dark:text-rose-400" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {placesLoading && places.length === 0 && (
                    <LoadingListSkeleton
                      rows={2}
                      variant="places"
                      label="Loading places…"
                    />
                  )}
                  {!placesLoading && places.length === 0 && (
                    <p className="py-4 text-center text-xs text-zinc-400 dark:text-zinc-500">
                      No geofenced places yet.
                    </p>
                  )}
                </div>

                {placeTransitions.length > 0 && (
                  <div className="border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                      Activity
                    </div>
                    <div className="space-y-1 text-[11px]">
                      {placeTransitions.map((evt, idx) => (
                        <div
                          key={evt.id ?? `${evt.placeId}-${evt.userId}-${evt.recordedAt}-${idx}`}
                          className="flex items-center justify-between text-zinc-600 dark:text-zinc-400"
                        >
                          <span className="truncate">
                            <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                              {evt.username}
                            </span>{' '}
                            {evt.transition === 'enter' ? 'arrived at' : 'left'}{' '}
                            <span className="font-medium text-zinc-950 dark:text-zinc-100">
                              {evt.placeName}
                            </span>
                          </span>
                          <span className="ml-2 shrink-0 text-[10px] text-zinc-400 dark:text-zinc-500">
                            {new Date(evt.recordedAt).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Check-Ins Tab */}
            {inspectorTab === 'requests' && (
              <div key="tab-requests" className="lo-tab-enter flex-1 space-y-3 overflow-y-auto p-3">
                {activeGroup && activeGroup.members.some((m) => m.userId !== session.user.id) ? (
                  <form onSubmit={handleSendCheckInRequest} className="flex gap-1.5">
                    <select
                      value={checkinTargetUserId}
                      onChange={(e) => setCheckinTargetUserId(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-900 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                    >
                      {activeGroup.members
                        .filter((m) => m.userId !== session.user.id)
                        .map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.username}
                          </option>
                        ))}
                    </select>
                    <select
                      value={checkinDuration}
                      onChange={(e) => setCheckinDuration(Number(e.target.value))}
                      className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-500 dark:focus:bg-zinc-800"
                    >
                      <option value={15}>15m</option>
                      <option value={30}>30m</option>
                      <option value={60}>60m</option>
                    </select>
                    <button
                      type="submit"
                      disabled={checkinBusy || !checkinTargetUserId}
                      className="lo-press flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-950 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-70 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                    >
                      {checkinBusy && !checkinRespondingId && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      <span>{checkinBusy && !checkinRespondingId ? 'Sending...' : 'Ask'}</span>
                    </button>
                  </form>
                ) : (
                  <p className="text-xs text-zinc-400 dark:text-zinc-500">
                    Invite another member to request check-ins.
                  </p>
                )}

                {checkinError && (
                  <p className="lo-feedback-in text-[11px] text-rose-600 dark:text-rose-400">
                    {checkinError}
                  </p>
                )}
                {checkinFeedback && (
                  <p className="lo-feedback-in flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="h-3 w-3" />
                    {checkinFeedback}
                  </p>
                )}

                <div className="space-y-1.5">
                  {locationRequests.map((req) => {
                    const isIncoming = req.targetUserId === session.user.id;
                    const respondingThis = checkinRespondingId === req.id;
                    return (
                      <div
                        key={req.id}
                        className="rounded-lg border border-zinc-100 bg-zinc-50/75 p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-800/60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-zinc-950 dark:text-zinc-100">
                            {isIncoming
                              ? `${req.requesterUsername} asked (${req.suggestedDurationMinutes}m)`
                              : `Asked ${req.targetUsername} (${req.suggestedDurationMinutes}m)`}
                          </span>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                            {req.status}
                          </span>
                        </div>
                        {isIncoming && req.status === 'pending' && (
                          <div className="mt-2 flex gap-1.5">
                            <button
                              type="button"
                              disabled={checkinBusy}
                              onClick={() => void handleRespondCheckIn(req.id, 'accept')}
                              className="lo-press flex flex-1 items-center justify-center gap-1 rounded-lg bg-zinc-950 py-1.5 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                            >
                              {respondingThis ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}
                              {respondingThis ? 'Saving...' : 'Accept'}
                            </button>
                            <button
                              type="button"
                              disabled={checkinBusy}
                              onClick={() => void handleRespondCheckIn(req.id, 'decline')}
                              className="lo-press flex flex-1 items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700"
                            >
                              {respondingThis ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <X className="h-3 w-3" />
                              )}
                              Decline
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {requestsLoading && locationRequests.length === 0 && (
                    <LoadingListSkeleton
                      rows={2}
                      variant="compact"
                      label="Loading check-in requests…"
                    />
                  )}
                  {!requestsLoading && locationRequests.length === 0 && (
                    <p className="py-4 text-center text-xs text-zinc-400 dark:text-zinc-500">
                      No check-in requests yet.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-Left Floating Profile Pill & Map Credits (lg+ only so narrow tablet viewports never collide with centered controls) */}
      <div
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute bottom-[calc(0.75rem+var(--lo-safe-bottom,0px))] left-[calc(0.75rem+var(--lo-safe-left,0px))] z-20 hidden items-end gap-2 transition-all duration-300 lg:bottom-[calc(1rem+var(--lo-safe-bottom,0px))] lg:left-[calc(1rem+var(--lo-safe-left,0px))] lg:flex ${focusFadeClass}`}
      >
        <div className="lo-float-in pointer-events-auto flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-white/95 py-1.5 pl-2 pr-2 shadow-[0_8px_28px_rgba(9,9,11,0.08)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
          <button
            type="button"
            onClick={() => setAccountSettingsOpen(true)}
            title="Account settings & profile photo"
            className="lo-press flex items-center gap-2.5 rounded-lg pr-1 text-left transition hover:opacity-85"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-950 text-xs font-bold text-white dark:bg-zinc-800">
              {isSafeAvatarUrl(session.user.avatarUrl) ? (
                <img
                  src={session.user.avatarUrl}
                  alt={session.user.username}
                  className="h-full w-full object-cover"
                />
              ) : (
                session.user.username.slice(0, 1).toUpperCase()
              )}
            </span>
            <div className="leading-tight">
              <div className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                {session.user.username}
              </div>
              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                {session.user.role === 'HOST_ADMIN' ? 'Host Admin · Settings' : 'Account Settings'}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setAccountSettingsOpen(true)}
            title="Account settings"
            className="lo-press rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            className="lo-press rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="pointer-events-auto relative">
          {creditsOpen && (
            <div className="lo-float-in mb-2 w-60 rounded-xl border border-zinc-200/80 bg-white/95 p-3 text-[11px] leading-relaxed text-zinc-600 shadow-[0_12px_32px_rgba(9,9,11,0.12)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-300">
              <div className="mb-1 font-semibold text-zinc-950 dark:text-zinc-50">Map Credits</div>
              <p>
                Icons:{' '}
                <a
                  href="https://github.com/mapbox/maki"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-100 dark:decoration-zinc-600"
                >
                  Mapbox Maki
                </a>{' '}
                (CC0 1.0)
              </p>
              <p>
                Font:{' '}
                <a
                  href="https://github.com/tokotype/PlusJakartaSans"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-100 dark:decoration-zinc-600"
                >
                  Plus Jakarta Sans
                </a>{' '}
                (OFL 1.1)
              </p>
              <p>Data: OpenStreetMap · Protomaps</p>
              <p>
                Sound effects:{' '}
                <a
                  href={UISFX_ATTRIBUTION.homepageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-100 dark:decoration-zinc-600"
                >
                  {UISFX_ATTRIBUTION.name}
                </a>{' '}
                by {UISFX_ATTRIBUTION.author} ({UISFX_ATTRIBUTION.codeLicense} /{' '}
                {UISFX_ATTRIBUTION.audioLicense}) ·{' '}
                <a
                  href={UISFX_ATTRIBUTION.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-100 dark:decoration-zinc-600"
                >
                  GitHub
                </a>
              </p>
              <p className="mt-1 border-t border-zinc-100 pt-1 dark:border-zinc-800">
                App:{' '}
                <a
                  href="https://github.com/Dowiw/LovedOnes"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 dark:text-zinc-100 dark:decoration-zinc-600"
                >
                  Source (AGPL-3.0)
                </a>
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCreditsOpen((v) => !v)}
            className="lo-press rounded-lg border border-zinc-200/80 bg-white/90 px-2.5 py-1.5 text-[10px] font-medium text-zinc-500 shadow-sm backdrop-blur-xl transition hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
          >
            © Maki · OSM
          </button>
        </div>
      </div>

      {/* Trails Time-Range, Trip Explorer & Synchronized Timelapse Overlay */}
      {mapViewMode === 'trails' && (
        <TrailsTimelapseOverlay
          trails={trails}
          matchedTrails={matchedTrails}
          places={places}
          members={trailMemberOptions}
          meta={trailsMeta}
          loading={trailsLoading}
          timeRange={trailTimeRange}
          onChangeTimeRange={(next) => {
            setFocusedTrip(null);
            setTrailTimeRange(next);
          }}
          selectedMemberId={trailSelectedMemberId}
          onChangeSelectedMemberId={(uid) => {
            setTrailSelectedMemberId(uid);
            setTimelapseFollowUserId(null);
          }}
          trailDisplayMode={trailDisplayMode}
          onChangeTrailDisplayMode={setTrailDisplayMode}
          colorTrailsByActivity={colorTrailsByActivity}
          onToggleColorByActivity={() => setColorTrailsByActivity((prev) => !prev)}
          focusedTrip={focusedTrip}
          onSelectTrip={(trip) => {
            setFocusedTrip(trip);
            if (trip) {
              setFocusedTripNonce((n) => n + 1);
            }
          }}
          focusMode={timelapseFocusMode}
          onChangeFocusMode={setTimelapseFocusMode}
          followUserId={timelapseFollowUserId}
          onChangeFollowUserId={setTimelapseFollowUserId}
          onFitTrails={() => setFitTrailsNonce((n) => n + 1)}
          onTimelapseFrame={setTimelapseFrame}
          hideTopBar={menuOpen || groupPopoverOpen}
          hideBottomBarOnCompact={
            rightOpen || desktopMapOptionsOpen || mobileControlsOpen || menuOpen || groupPopoverOpen
          }
          hideBottomBarOnMedium={desktopMapOptionsOpen}
          closePopoversNonce={closeTrailPopoversNonce}
          activityColors={activityColors}
          moments={trailsMoments}
          storyMode={storyMode}
          onChangeStoryMode={setStoryMode}
          storyModalOpen={Boolean(activeVideoModal)}
          onOpenMoment={(snippet, opts) => {
            if (!activeGroup) return;
            setActiveVideoModal({
              snippet,
              groupId: activeGroup.id,
              fromStory: opts?.fromStory,
            });
          }}
          onActiveMomentChange={setActiveMomentSnippet}
          onOpenCustomizeMapColors={() => {
            setCustomizeTab('map');
            setCustomizeOpen(true);
            void playSoundCue('ui_open');
          }}
          onSoundCue={(cue) => void playSoundCue(cue)}
          onRequestCloseOtherPanels={() => {
            setMenuOpen(false);
            setGroupPopoverOpen(false);
            setMobileControlsOpen(false);
            setDesktopMapOptionsOpen(false);
            if (typeof window !== 'undefined' && window.innerWidth < 640) {
              setRightOpen(false);
            }
          }}
        />
      )}

      {/* Bottom-Center Floating Map View Mode Switcher */}
      <div
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-auto absolute bottom-[calc(0.75rem+var(--lo-safe-bottom,0px))] left-1/2 z-20 flex max-w-[calc(100vw-7rem)] -translate-x-1/2 flex-col items-center gap-1.5 transition-all duration-300 sm:bottom-[calc(1rem+var(--lo-safe-bottom,0px))] sm:max-w-none ${
          isTimelapseFocus ? 'translate-y-4 opacity-0 pointer-events-none [&_*]:!pointer-events-none' : ''
        }`}
      >
        <div className="lo-float-in flex items-center gap-0.5 rounded-xl border border-zinc-200/80 bg-white/95 p-1 text-[11px] font-semibold shadow-[0_8px_28px_rgba(9,9,11,0.1)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95 sm:gap-1 sm:text-xs">
          {(
            [
              ['live', 'Live', MapPin],
              ['trails', 'Trails', Route],
              ['places', 'Places', Layers],
            ] as const
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setMapViewMode(mode)}
              className={`lo-press flex items-center gap-1 rounded-lg px-2 py-1.5 transition sm:gap-1.5 sm:px-3.5 ${
                mapViewMode === mode
                  ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {label}
            </button>
          ))}
          {(locations.length > 0 || selfLocation) && (
            <>
              <span className="mx-0.5 h-4 w-px bg-zinc-200 dark:bg-zinc-700" aria-hidden="true" />
              <button
                type="button"
                title="Fit all group members"
                aria-label="Fit all group members"
                onClick={() => {
                  setSelectedUserId(null);
                  setSelectedPlaceId(null);
                  setMapViewMode((prev) => (prev === 'places' ? 'live' : prev));
                  setFitAllNonce((n) => n + 1);
                }}
                className="lo-press flex items-center gap-1 rounded-lg px-2 py-1.5 text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fit All</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mobile Portrait (< sm): Bottom-Left Progressive Disclosure Controls (GPS + Zoom + North + Map Options) */}
      <div
        ref={mobileControlsRef}
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute bottom-[calc(0.75rem+var(--lo-safe-bottom,0px))] left-[calc(0.75rem+var(--lo-safe-left,0px))] z-20 flex flex-col items-start gap-2 transition-all duration-300 sm:hidden ${focusFadeClass}`}
      >
        {mobileControlsOpen && (
          <div className="lo-float-in pointer-events-auto w-[min(18rem,calc(100vw-1.5rem))] space-y-3 rounded-xl border border-zinc-200/85 bg-white/95 p-3 shadow-[0_14px_40px_rgba(9,9,11,0.16)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            {/* Live GPS Controls */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                Location Beacon
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGeoSharing((s) => !s)}
                  className={`lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                    geoSharing
                      ? 'border border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-950/60 dark:text-emerald-200'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                  {geoSharing ? 'Stop GPS' : 'Share GPS'}
                </button>
                {selfLocation && (
                  <button
                    type="button"
                    title="Center on my location"
                    aria-label="Center on my location"
                    onClick={() => {
                      handleLocateOrShareGps();
                      setMobileControlsOpen(false);
                    }}
                    className="lo-press rounded-lg border border-zinc-200 bg-white p-2 text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    <LocateFixed className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={sendingTestPing}
                  onClick={() => void handleSendTestPing()}
                  className="lo-press flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  {sendingTestPing && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>Ping</span>
                </button>
              </div>
              {geoStatus && (
                <p className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                  {geoStatus}
                </p>
              )}
            </div>

            {/* Zoom & Return North */}
            <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                <button
                  type="button"
                  onClick={() => handleZoomStep(-1)}
                  title="Zoom out"
                  aria-label="Zoom out"
                  className="lo-press flex h-8 w-8 items-center justify-center rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleZoomStep(1)}
                  title="Zoom in"
                  aria-label="Zoom in"
                  className="lo-press flex h-8 w-8 items-center justify-center rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={handleResetNorth}
                title="Reset map orientation to North"
                className="lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
              >
                <CompassNorthNeedle bearingDeg={mapBearing} className="h-3.5 w-3.5" />
                <span>North</span>
              </button>
            </div>

            {/* Projection & Day/Night */}
            <div className="space-y-2 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <Globe className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  View
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                  {(
                    [
                      ['globe', 'Globe'],
                      ['mercator', 'Flat'],
                    ] as const
                  ).map(([mode, label]) => {
                    const disabled = mode === 'globe' && !globeSupported;
                    const active = (globeSupported ? mapProjection : 'mercator') === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={disabled}
                        title={disabled ? 'Globe view unsupported on this browser' : undefined}
                        onClick={() => handleChangeMapProjection(mode)}
                        className={`lo-press rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                          active
                            ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  <Moon className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Day / Night
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showTerminator}
                  onClick={handleToggleTerminator}
                  className={`lo-press rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    showTerminator
                      ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  {showTerminator ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            {/* Map Theme */}
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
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
                    onClick={() => handleChangeMapTheme(pref)}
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

            {/* Map Labels */}
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">Labels</span>
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                {(
                  [
                    ['en', 'EN'],
                    ['local', 'Local'],
                  ] as const
                ).map(([lang, label]) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => handleChangeLabelLanguage(lang)}
                    className={`lo-press rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      labelLanguage === lang
                        ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setMobileControlsOpen(false);
                  setCustomizeTab('map');
                  setCustomizeOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-100 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-1.5">
                  <Palette className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Trail &amp; Map Colors
                </span>
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400">Customize →</span>
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            setGroupPopoverOpen(false);
            setMenuOpen(false);
            setRightOpen(false);
            setCloseTrailPopoversNonce((n) => n + 1);
            setMobileControlsOpen((v) => !v);
          }}
          aria-expanded={mobileControlsOpen}
          aria-label="Map controls and GPS options"
          title="Live GPS, zoom, north & map options"
          className={`lo-press pointer-events-auto relative flex h-10 w-10 items-center justify-center rounded-xl border shadow-[0_8px_24px_rgba(9,9,11,0.12)] backdrop-blur-xl transition ${
            mobileControlsOpen
              ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
              : 'border-zinc-200/85 bg-white/95 text-zinc-800 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100'
          }`}
        >
          {mobileControlsOpen ? (
            <X className="h-4 w-4" />
          ) : (
            <SlidersHorizontal className="h-4 w-4" />
          )}
          {geoSharing && !mobileControlsOpen && (
            <span
              title="Live GPS active"
              className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-zinc-900"
            />
          )}
        </button>
      </div>

      {/* Mobile Portrait (< sm): Bottom-Right Inspector Panel Toggle */}
      <div
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute bottom-[calc(0.75rem+var(--lo-safe-bottom,0px))] right-[calc(0.75rem+var(--lo-safe-right,0px))] z-20 transition-all duration-300 sm:hidden ${focusFadeClass}`}
      >
        <button
          type="button"
          onClick={() => {
            setGroupPopoverOpen(false);
            setMenuOpen(false);
            setMobileControlsOpen(false);
            setDesktopMapOptionsOpen(false);
            setCloseTrailPopoversNonce((n) => n + 1);
            setRightOpen((v) => !v);
          }}
          aria-expanded={rightOpen}
          aria-label="Toggle group inspector panel"
          title="Toggle inspector panel"
          className={`lo-press pointer-events-auto relative flex h-10 w-10 items-center justify-center rounded-xl border shadow-[0_8px_24px_rgba(9,9,11,0.12)] backdrop-blur-xl transition ${
            rightOpen
              ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
              : 'border-zinc-200/85 bg-white/95 text-zinc-800 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100'
          }`}
        >
          <PanelRight className="h-4 w-4" />
          {!rightOpen && unreadChatCount + pendingIncomingCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-zinc-950 px-1 text-[9px] font-bold text-white ring-2 ring-white dark:bg-zinc-100 dark:text-zinc-950 dark:ring-zinc-900">
              {unreadChatCount + pendingIncomingCount > 9
                ? '9+'
                : unreadChatCount + pendingIncomingCount}
            </span>
          )}
        </button>
      </div>

      {/* Desktop & Landscape (sm+): Bottom-Right Cluster [Map Options Box] + [Circular GPS Button] + [North / + / - Pill] */}
      <div
        ref={desktopControlsRef}
        aria-hidden={isTimelapseFocus}
        className={`pointer-events-none absolute bottom-[calc(1rem+var(--lo-safe-bottom,0px))] right-[calc(1rem+var(--lo-safe-right,0px))] hidden flex-col items-end gap-2 transition-all duration-300 sm:flex ${
          desktopMapOptionsOpen ? 'z-30' : 'z-20'
        } ${focusFadeClass}`}
      >
        {desktopMapOptionsOpen && (
          <div className="lo-float-in pointer-events-auto w-[280px] space-y-3 rounded-xl border border-zinc-200/85 bg-white/95 p-3.5 shadow-[0_14px_40px_rgba(9,9,11,0.14)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Map Options
              </span>
              <button
                type="button"
                onClick={() => setDesktopMapOptionsOpen(false)}
                aria-label="Close map options"
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Projection: Globe / Flat */}
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                <Globe className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                Projection
              </span>
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                {(
                  [
                    ['globe', 'Globe'],
                    ['mercator', 'Flat'],
                  ] as const
                ).map(([mode, label]) => {
                  const disabled = mode === 'globe' && !globeSupported;
                  const active = (globeSupported ? mapProjection : 'mercator') === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={disabled}
                      title={disabled ? 'Globe view unsupported on this browser' : undefined}
                      onClick={() => handleChangeMapProjection(mode)}
                      className={`lo-press rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        active
                          ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Day / Night Terminator */}
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                <Moon className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                Day / Night
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showTerminator}
                onClick={handleToggleTerminator}
                className={`lo-press rounded-lg px-3 py-1 text-[11px] font-semibold transition ${
                  showTerminator
                    ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                }`}
              >
                {showTerminator ? 'On' : 'Off'}
              </button>
            </div>

            {/* Map Theme */}
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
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
                    onClick={() => handleChangeMapTheme(pref)}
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

            {/* Map Labels */}
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <span className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                <Globe className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                Labels
              </span>
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                {(
                  [
                    ['en', 'EN'],
                    ['local', 'Local'],
                  ] as const
                ).map(([lang, label]) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => handleChangeLabelLanguage(lang)}
                    className={`lo-press rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      labelLanguage === lang
                        ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setDesktopMapOptionsOpen(false);
                  setCustomizeTab('map');
                  setCustomizeOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-100 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-1.5">
                  <Palette className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  Trail &amp; Map Colors
                </span>
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400">Customize →</span>
              </button>
            </div>

            {/* Location Beacon Actions */}
            <div className="space-y-1.5 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGeoSharing((s) => !s)}
                  className={`lo-press flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    geoSharing
                      ? 'border border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-950/60 dark:text-emerald-200'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200'
                  }`}
                >
                  <Radio className="h-3 w-3" />
                  {geoSharing ? 'Stop Live GPS' : 'Share Live GPS'}
                </button>
                <button
                  type="button"
                  disabled={sendingTestPing}
                  onClick={() => void handleSendTestPing()}
                  className="lo-press flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  {sendingTestPing && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>Test Ping</span>
                </button>
              </div>
              {geoStatus && (
                <p className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                  {geoStatus}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="pointer-events-auto flex items-end gap-2">
          {/* Compact Square Map Options Box */}
          <button
            type="button"
            onClick={() => {
              setGroupPopoverOpen(false);
              setMenuOpen(false);
              setCloseTrailPopoversNonce((n) => n + 1);
              setDesktopMapOptionsOpen((v) => {
                const next = !v;
                if (next && typeof window !== 'undefined' && window.innerWidth < 640) {
                  setRightOpen(false);
                }
                return next;
              });
            }}
            aria-expanded={desktopMapOptionsOpen}
            aria-label="Map options (Globe, Day/Night, Theme, Labels)"
            title="Map options"
            className={`lo-press flex h-10 w-10 items-center justify-center rounded-xl border shadow-[0_8px_24px_rgba(9,9,11,0.1)] backdrop-blur-xl transition ${
              desktopMapOptionsOpen
                ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                : 'border-zinc-200/85 bg-white/95 text-zinc-800 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>

          {/* Circular Google Maps-Style Live GPS Button */}
          <button
            type="button"
            onClick={handleLocateOrShareGps}
            aria-label={geoSharing ? 'Center on my live location' : 'Share and center on live GPS'}
            title={
              geoSharing
                ? 'Live GPS active — click to center on you'
                : 'Share live GPS & center on you'
            }
            className={`lo-press relative flex h-11 w-11 items-center justify-center rounded-full border shadow-[0_10px_28px_rgba(9,9,11,0.14)] backdrop-blur-xl transition ${
              geoSharing
                ? 'border-emerald-500/50 bg-white/95 text-emerald-600 hover:bg-emerald-50 dark:border-emerald-400/45 dark:bg-zinc-900/95 dark:text-emerald-400 dark:hover:bg-zinc-800'
                : 'border-zinc-200/85 bg-white/95 text-zinc-800 hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <LocateFixed className="h-[18px] w-[18px]" />
            {geoSharing && (
              <span className="absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-zinc-900" />
            )}
          </button>

          {/* Vertical Navigation Pill: Return North + Zoom In + Zoom Out */}
          <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-200/85 bg-white/95 shadow-[0_8px_24px_rgba(9,9,11,0.1)] backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/95">
            <button
              type="button"
              onClick={handleResetNorth}
              aria-label="Reset map orientation to North"
              title="Reset orientation to North"
              className="lo-press flex h-9 w-9 items-center justify-center text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <CompassNorthNeedle bearingDeg={mapBearing} className="h-4 w-4" />
            </button>
            <div className="h-px bg-zinc-200/80 dark:bg-zinc-800" />
            <button
              type="button"
              onClick={() => handleZoomStep(1)}
              aria-label="Zoom in"
              title="Zoom in"
              className="lo-press flex h-9 w-9 items-center justify-center text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <Plus className="h-4 w-4" />
            </button>
            <div className="h-px bg-zinc-200/80 dark:bg-zinc-800" />
            <button
              type="button"
              onClick={() => handleZoomStep(-1)}
              aria-label="Zoom out"
              title="Zoom out"
              className="lo-press flex h-9 w-9 items-center justify-center text-zinc-700 transition hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <QrJoinModal
        open={joinQrOpen}
        mode="authenticated"
        accessToken={session.accessToken}
        isOnboardingPrompt={joinQrOnboardingPrompt}
        onClose={() => {
          if (joinQrOnboardingPrompt) {
            setInvitePromptDismissed(true);
          }
          setJoinQrOpen(false);
          setJoinQrOnboardingPrompt(false);
        }}
        onJoinedGroup={(groupId) => {
          setInvitePromptDismissed(true);
          void refreshGroups(session.accessToken).then(() => {
            setActiveGroupId(groupId);
          });
        }}
      />

      <AccountSettingsModal
        open={accountSettingsOpen}
        session={session}
        onClose={() => {
          setAccountSettingsOpen(false);
          void playSoundCue('ui_close');
        }}
        onOpenCustomize={() => {
          setCustomizeTab('interface');
          setCustomizeOpen(true);
          void playSoundCue('ui_open');
        }}
        onOpenSounds={() => {
          void sharedAudioEngine.unlock();
          setSoundsOpen(true);
          void playSoundCue('ui_open');
        }}
        onSessionUpdated={(next) => {
          setSession(next);
          setLocations((prev) =>
            prev.map((loc) =>
              loc.userId === next.user.id
                ? { ...loc, username: next.user.username, avatarUrl: next.user.avatarUrl ?? null }
                : loc,
            ),
          );
          setGroups((prev) =>
            prev.map((grp) => ({
              ...grp,
              members: grp.members.map((m) =>
                m.userId === next.user.id
                  ? { ...m, username: next.user.username, avatarUrl: next.user.avatarUrl ?? null }
                  : m,
              ),
            })),
          );
        }}
      />

      <CustomizeAppearanceModal
        open={customizeOpen}
        initialTab={customizeTab}
        username={session.user.username}
        session={session}
        mapThemePreference={mapThemePreference}
        resolvedTheme={resolvedMapTheme}
        customization={customization}
        onChangeMapTheme={handleChangeMapTheme}
        onSessionUpdated={(next) => {
          setSession(next);
          setLocations((prev) =>
            prev.map((loc) =>
              loc.userId === next.user.id
                ? {
                    ...loc,
                    haloColor: next.user.haloColor ?? null,
                    fuzzCircleColor: next.user.fuzzCircleColor ?? null,
                  }
                : loc,
            ),
          );
        }}
        onUpdate={updateCustomization}
        onResetAll={resetCustomization}
        onClose={() => {
          setCustomizeOpen(false);
          void playSoundCue('ui_close');
        }}
      />

      <SoundsVolumeModal
        open={soundsOpen}
        username={session.user.username}
        userId={session.user.id}
        accessToken={session.accessToken}
        soundLibrary={soundLibraryStatus}
        preferences={soundPrefs}
        customClips={customSoundClips}
        onUpdatePreferences={handleUpdateSoundPrefs}
        onCustomClipChange={(slot, clip) => {
          setCustomSoundClips((prev) => {
            const next = { ...prev };
            if (clip) {
              next[slot] = clip;
            } else {
              delete next[slot];
            }
            return next;
          });
        }}
        onResetAll={handleResetSoundSettings}
        onClose={() => {
          setSoundsOpen(false);
          void playSoundCue('ui_close');
        }}
      />

      <ShareLocationVideoModal
        open={shareVideoOpen}
        accessToken={session.accessToken}
        groups={groups}
        activeGroupId={activeGroup?.id ?? null}
        places={places}
        selfLocation={selfLocation}
        pickedCoords={pickedVideoCoords}
        onStartPickOnMap={() => {
          setShareVideoOpen(false);
          setPickingVideoCoords(true);
        }}
        onClose={() => {
          setShareVideoOpen(false);
          setPickingVideoCoords(false);
        }}
        onCreated={(snippet) => {
          setPickedVideoCoords(null);
          if (activeGroup && snippet.groupIds.includes(activeGroup.id)) {
            setLocationVideos((prev) =>
              prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
            );
            setTrailsMoments((prev) =>
              prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
            );
          }
        }}
      />

      <LocationVideoPlayerModal
        snippet={activeVideoModal?.snippet ?? null}
        groupId={activeVideoModal?.groupId ?? null}
        fromStory={activeVideoModal?.fromStory}
        accessToken={session.accessToken}
        currentUserId={session.user.id}
        currentUserRole={session.user.role}
        onClose={() => setActiveVideoModal(null)}
        onDeleted={(snippetId) => {
          setLocationVideos((prev) => prev.filter((v) => v.id !== snippetId));
          setTrailsMoments((prev) => prev.filter((v) => v.id !== snippetId));
        }}
      />

      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
}
