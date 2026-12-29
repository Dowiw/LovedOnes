import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native';
import {
  Camera,
  type CameraRef,
  GeoJSONSource,
  Layer,
  Map,
  type MapRef,
  Marker,
} from '@maplibre/maplibre-react-native';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { io, Socket } from 'socket.io-client';
import {
  ArrowUp,
  Camera as CameraIcon,
  Check,
  CheckCheck,
  Compass,
  Mic,
  PanelRight,
  Paperclip,
  Route as RouteIcon,
  Square,
  X,
} from 'lucide-react-native';
import {
  alignMomentsToTimelapse,
  averageNearbyTrailPings,
  buildExternalMapsUrls,
  buildGeodesicCircleRing,
  buildSolarTerminatorGeoJson,
  buildTimelapseTimeline,
  buildTrailGeoJsonFeatures,
  buildTrailTrips,
  DEFAULT_EXACT_HALO_COLOR,
  DEFAULT_FUZZ_CIRCLE_COLOR,
  DEFAULT_FUZZED_HALO_COLOR,
  DEFAULT_USER_CUSTOMIZATION,
  findCoveringRegions,
  FUZZED_AREA_RADIUS_METERS,
  GroupSnapshotCache,
  hexToRgba,
  isPointCoveredByRegions,
  CLUSTER_GEO_MAX_RADIUS_METERS,
  findCountryAtCoordinates,
  haversineMeters,
  isSafeAvatarUrl,
  isSafeHexColor,
  normalizeProtomapsPlaceKind,
  pickZoomAwareClusterLabel,
  type ClusterGeoCandidate,
  mergeChatReadCursor,
  parseInviteInput,
  parseUserCustomization,
  resolveActivityColors,
  resolveFallbackTrailColor,
  resolveInterfaceThemeTokens,
  resolveMessageDeliveryStatus,
  resolveTrailPointDetails,
  sampleTimelapseFrame,
  sortTrailTrips,
  TRAIL_ACTIVITY_META,
  virtualToRealMs,
  withMinDelay,
  WORLD_LAND_GEOJSON,
  type AppVersionInfo,
  type ChatMessage,
  type ClientChatMessage,
  type GroupChatReadCursor,
  type GroupPlace,
  type GroupRole,
  type LocationBroadcast,
  type LocationRequestItem,
  type LocationShareLinkItem,
  type LocationVideoSnippet,
  type ClusterableMapItem,
  type MapDownloadJob,
  type MapRegion,
  type MatchedUserTrail,
  type TrailActivityMode,
  type MemberPresenceUpdate,
  type MessageAttachment,
  type PlaceTransitionEvent,
  type PrivacyMode,
  type TimelapseSpeedOption,
  type TrailDisplayMode,
  type TrailPointDetails,
  type TrailsResponseMeta,
  type TrailTripSort,
  type TrailTripSummary,
  type TripDetail,
  type UserCustomization,
} from '@loved-ones/shared';
import { ColorPickerSheet } from '../components/ColorPickerSheet';
import {
  MobileCustomizeModal,
  type MobileCustomizeTab,
} from '../components/MobileCustomizeModal';
import {
  BottomModeDock,
  type MobileMapViewMode,
} from '../components/map/bottom-mode-dock';
import {
  GroupInspectorSheet,
  type MobileInspectorTab,
} from '../components/map/group-inspector-sheet';
import { InspectorRequestsTab } from '../components/map/inspector-requests-tab';
import {
  MapControlsPopover,
  type MobileControlsViewMode,
} from '../components/map/map-controls-popover';
import {
  AnimatedClusterMarker,
  MobileClusterOverlay,
  type MobileCameraBreadcrumb,
  type MobileClusterItemMeta,
} from '../components/map/mobile-cluster-overlay';
import {
  buildMobileScreenClusters,
  computeClusterSpreadBounds,
  reconcileAnimatedClusters,
  type AnimatedClusterSlot,
  type MobileCameraSnapshot,
} from '../components/map/mobile-map-clustering';
import { MobileMessengerFocusView } from '../components/map/mobile-messenger-focus-view';
import { TopMapCapsule } from '../components/map/top-map-capsule';
import { FloatingIconButton, FloatingSurface } from '../components/ui/floating-surface';
import { APP_FONTS } from '../components/ui/fonts';
import { buildMobileUiTokens } from '../components/ui/m3-tokens';
import { AnimatedPresence } from '../components/ui/motion';
import { SegmentedControl } from '../components/ui/segmented-control';
import {
  formatDateAndClock,
  MobileTimelapseBar,
  MobileTrailsTabContent,
  type MobileTrailsTimeRange,
} from '../components/MobileTrailsControls';
import { MobileTripsPanel } from '../components/MobileTripsPanel';
import { tripSnapshotToLocationBroadcasts } from '../services/tripsApi';
import { MobileChatVideoCard } from '../components/MobileChatVideoCard';
import {
  formatMobileBytes,
  MobileAudioAttachmentRow,
  MobileImageLightboxModal,
  MobileLocationVideoPlayerModal,
  MobileShareVideoModal,
} from '../components/MobileMediaModals';
import {
  checkMobileAppVersion,
  formatAppUpdateNotice,
  INSTALLED_APP_VERSION,
} from '../services/appVersion';
import { pickAndCropSquareAvatar } from '../services/avatarPicker';
import {
  isBackgroundTrackingActive,
  sendPresenceHeartbeat,
  startBackgroundTracking,
  stopBackgroundTracking,
  syncAdaptiveTrackingForPosition,
  syncRecoveryGeofenceForPosition,
} from '../services/backgroundLocation';
import { groupChatMessagesForDisplay } from '../services/chatFormatting';
import { formatUserError } from '../services/errorFormatter';
import {
  getLocationPermissionStatus,
  LocationPermissionResult,
  requestLocationPermissionsOnLaunch,
} from '../services/locationPermissions';
import {
  describeLastNearPlace,
  describeMemberStatus,
  formatLastSeenRelative,
  normalizeBearingDegrees,
} from '../services/memberDetails';
import { sendLocalNotification } from '../services/notifications';
import { uploadMultipartFile } from '../services/multipartUpload';
import {
  flushOfflineMoments,
  getPendingMomentCount,
} from '../services/offlineMomentQueue';
import {
  enqueueLocationPoints,
  flushOfflineLocations,
  getPendingLocationCount,
} from '../services/offlineQueue';
import {
  formatServerHostLabel,
  getGeometricFonts,
  getOnboardingPalette,
  type OnboardingPalette,
} from '../services/onboardingTheme';
import {
  buildMobileMapStyle,
  checkForOtaUpdate,
  deleteCachedRegionPmtiles,
  downloadOfflineRegionPmtilesWithProgress,
  estimateOfflineRegionSize,
  formatCacheBytes,
  getCachedRegionPmtilesInfo,
  getCachedRegionPmtilesUri,
  type MapLabelLanguage,
  type OfflineCacheInfo,
  type OfflineDownloadProgress,
  type ResolvedMobileMapTheme,
  resolveMobileMapTheme,
} from '../services/pmtilesStyle';
import { useSafeAreaInsets } from '../services/safeArea';
import {
  clearSessionConfig,
  clearUserCustomization,
  getBackgroundTrackingEnabled,
  getMapThemePreference,
  getOfflineMapAutoUpdatePreference,
  getSavedMapViewport,
  getShowTerminatorPreference,
  getUserCustomization,
  type MobileMapThemePreference,
  MobileStoredConfig,
  saveMapThemePreference,
  saveOfflineMapAutoUpdatePreference,
  saveSavedMapViewport,
  saveShowTerminatorPreference,
  saveStoredConfig,
  saveUserCustomization,
} from '../services/secureConfig';
import {
  createMobileShareLink,
  listMobileShareLinks,
  resolveMobileShareUrl,
  revokeMobileShareLink,
} from '../services/shareLinks';

const MOBILE_COLOR_PRESETS = ['#f59e0b', '#0ea5e9', '#10b981', '#8b5cf6', '#f43f5e', '#18181b'];
const PLACE_RADIUS_PRESETS = [100, 150, 300, 500, 1000];

interface GroupSummary {
  id: string;
  name: string;
  myRole?: GroupRole;
  myPrivacy: PrivacyMode;
}

type DrawerSnap = 'peek' | 'mid' | 'expanded';
type DrawerMode = 'people' | 'trails' | 'places';

interface MobileMapScreenProps {
  config: MobileStoredConfig;
  initialThemePreference?: MobileMapThemePreference;
  onThemePreferenceChange?: (pref: MobileMapThemePreference) => void;
  onSignedOut: (removedMessage?: string) => void;
}

export function MobileMapScreen({
  config,
  initialThemePreference = 'system',
  onThemePreferenceChange,
  onSignedOut,
}: MobileMapScreenProps) {
  const insets = useSafeAreaInsets();
  const systemColorScheme = useColorScheme();
  const [mapThemePreference, setMapThemePreference] = useState<MobileMapThemePreference>(
    initialThemePreference,
  );
  useEffect(() => {
    setMapThemePreference(initialThemePreference);
  }, [initialThemePreference]);
  const resolvedMapTheme = resolveMobileMapTheme(mapThemePreference, systemColorScheme);
  const [customization, setCustomization] = useState<UserCustomization>(
    DEFAULT_USER_CUSTOMIZATION,
  );
  const [customizeModalOpen, setCustomizeModalOpen] = useState(false);
  const [customizeTab, setCustomizeTab] = useState<MobileCustomizeTab>('interface');
  const ui = useMemo(
    () => getOnboardingPalette(resolvedMapTheme, customization),
    [resolvedMapTheme, customization],
  );
  const resolvedInterfaceTokens = useMemo(
    () => resolveInterfaceThemeTokens(customization, resolvedMapTheme),
    [customization, resolvedMapTheme],
  );
  const activityColors = useMemo(() => resolveActivityColors(customization), [customization]);
  const resolvedFallbackTrailColor = useMemo(
    () =>
      resolveFallbackTrailColor(
        customization,
        resolvedInterfaceTokens,
        resolvedMapTheme,
      ),
    [customization, resolvedInterfaceTokens, resolvedMapTheme],
  );
  const styles = useMemo(() => createMobileStyles(resolvedMapTheme, ui), [resolvedMapTheme, ui]);
  const mobileTokens = useMemo(
    () => buildMobileUiTokens(resolvedMapTheme, customization),
    [resolvedMapTheme, customization],
  );
  const fonts = getGeometricFonts(Platform.OS);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const serverUrl = (config.serverUrl ?? '').replace(/\/$/, '');
  const [accessToken, setAccessToken] = useState(config.accessToken ?? '');
  const [refreshToken, setRefreshToken] = useState(config.refreshToken ?? '');

  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState<string>(config.activeGroupId ?? '');
  const [locations, setLocations] = useState<LocationBroadcast[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [messages, setMessages] = useState<ClientChatMessage[]>([]);
  const [readCursors, setReadCursors] = useState<GroupChatReadCursor[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [chatText, setChatText] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatBanner, setChatBanner] = useState<ChatMessage | null>(null);
  const chatOpenRef = useRef(false);
  const lastMarkedReadRef = useRef<string | null>(null);
  const chatBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifiedMsgIdsRef = useRef<Set<string>>(new Set());
  chatOpenRef.current = chatOpen;

  // #27 Chat Attachments & Voice Memos + #36/#43 Location Video Snippets & Story Mode
  const [pendingAttachments, setPendingAttachments] = useState<MessageAttachment[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [chatAttachmentError, setChatAttachmentError] = useState<string | null>(null);
  const [lightboxAttachment, setLightboxAttachment] = useState<MessageAttachment | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const audioRecorderState = useAudioRecorderState(audioRecorder);
  const voiceRecordingCancelRef = useRef(false);

  const [locationVideos, setLocationVideos] = useState<LocationVideoSnippet[]>([]);
  const [trailsMoments, setTrailsMoments] = useState<LocationVideoSnippet[]>([]);
  const [storyMode, setStoryMode] = useState(false);
  const [activeVideoModal, setActiveVideoModal] = useState<{
    snippet: LocationVideoSnippet;
    fromStory?: boolean;
  } | null>(null);
  const [shareVideoModalOpen, setShareVideoModalOpen] = useState(false);
  const [pickingVideoCoords, setPickingVideoCoords] = useState(false);
  const [pickedVideoCoords, setPickedVideoCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const triggeredStoryIdsRef = useRef<Set<string>>(new Set());
  const storyAutoPausedRef = useRef(false);
  const prevStoryModalOpenRef = useRef(false);

  // Drawer snap geometry
  const peekHeight = 166;
  const midHeight = Math.min(356, Math.max(280, Math.round(windowHeight * 0.44)));
  const expandedHeight = Math.min(540, Math.max(380, Math.round(windowHeight * 0.66)));
  const drawerBoundsRef = useRef({ peek: peekHeight, mid: midHeight, expanded: expandedHeight });
  drawerBoundsRef.current = { peek: peekHeight, mid: midHeight, expanded: expandedHeight };

  const drawerHeightAnim = useRef(new Animated.Value(peekHeight)).current;
  const drawerHeightValueRef = useRef(peekHeight);
  const drawerSnapRef = useRef<DrawerSnap>('peek');
  const dragStartHeightRef = useRef(peekHeight);
  const [drawerSnap, setDrawerSnap] = useState<DrawerSnap>('peek');
  const [drawerMode, setDrawerMode] = useState<DrawerMode>('people');

  // Web-aligned small-screen chrome state (#38)
  const [mapViewMode, setMapViewMode] = useState<MobileMapViewMode>('live');
  const lastNonChatModeRef = useRef<'live' | 'trails' | 'places'>('live');
  const [groupPopoverOpen, setGroupPopoverOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [mobileControlsView, setMobileControlsView] =
    useState<MobileControlsViewMode>('main');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<MobileInspectorTab>('people');
  const [trailsPanelOpen, setTrailsPanelOpen] = useState(false);
  const [trailsSubTab, setTrailsSubTab] = useState<'trails' | 'trips'>('trails');
  const [planTripSeedPlace, setPlanTripSeedPlace] = useState<GroupPlace | null>(null);
  const [activeReplayTrip, setActiveReplayTrip] = useState<TripDetail | null>(null);
  const [pickingTripStop, setPickingTripStop] = useState(false);
  const [pickedTripStopCoords, setPickedTripStopCoords] = useState<{
    latitude: number;
    longitude: number;
    nonce: number;
  } | null>(null);
  const [resumeTripEditorNonce, setResumeTripEditorNonce] = useState(0);
  const [chatFilter, setChatFilter] = useState<'all' | 'media'>('all');

  // Location check-in requests for Inspector Alerts tab
  const [locationRequests, setLocationRequests] = useState<LocationRequestItem[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestActionBusyId, setRequestActionBusyId] = useState<string | null>(null);
  const [sendingRequestTargetId, setSendingRequestTargetId] = useState<string | null>(null);

  // Screen-space clustering + Zoom-to-Spread camera breadcrumb
  const [cameraSnapshot, setCameraSnapshot] = useState<MobileCameraSnapshot>({
    center: [13.4448, 52.5069],
    zoom: 11,
    bearing: 0,
  });
  const [openClusterId, setOpenClusterId] = useState<string | null>(null);
  const lastClusterPressAtRef = useRef(0);
  const lastClusterSnapshotAtRef = useRef(0);
  const clusterTransitionIdRef = useRef(0);
  const prevClusterSlotsRef = useRef<AnimatedClusterSlot[]>([]);
  const [animatedClusterSlots, setAnimatedClusterSlots] = useState<AnimatedClusterSlot[]>([]);
  const [cameraHistory, setCameraHistory] = useState<MobileCameraBreadcrumb[]>([]);

  // Member inspection & Trails / Timelapse
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [activeTrailUserId, setActiveTrailUserId] = useState<string | null>(null);
  const [memberTrailPoints, setMemberTrailPoints] = useState<LocationBroadcast[]>([]);
  const [memberMatchedTrails, setMemberMatchedTrails] = useState<MatchedUserTrail[]>([]);
  const [trailsMeta, setTrailsMeta] = useState<TrailsResponseMeta | null>(null);
  const [trailTimeRange, setTrailTimeRange] = useState<MobileTrailsTimeRange>(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      preset: '24h',
      customMode: 'day',
      customDay: today,
      customFrom: today,
      customTo: today,
    };
  });
  const [trailSortBy, setTrailSortBy] = useState<TrailTripSort>('newest');
  const [trailIncludeStays, setTrailIncludeStays] = useState(false);
  const [focusedTrip, setFocusedTrip] = useState<TrailTripSummary | null>(null);
  const [timelapsePlaying, setTimelapsePlaying] = useState(false);
  const [timelapseSpeed, setTimelapseSpeed] = useState<TimelapseSpeedOption>(10);
  const [timelapseLoop, setTimelapseLoop] = useState(false);
  const [timelapseCompactIdle, setTimelapseCompactIdle] = useState(true);
  const [timelapseVirtualMs, setTimelapseVirtualMs] = useState(0);
  const [timelapseEngaged, setTimelapseEngaged] = useState(false);
  const [timelapseFocusMode, setTimelapseFocusMode] = useState(false);
  const [timelapseFollowUserId, setTimelapseFollowUserId] = useState<string | null>(null);
  const programmaticCameraMoveUntilRef = useRef(0);
  const [trailDisplayMode, setTrailDisplayMode] = useState<TrailDisplayMode>('roads');
  const [colorTrailsByActivity, setColorTrailsByActivity] = useState(true);
  const [trailBusy, setTrailBusy] = useState(false);
  const trailFetchSeqRef = useRef(0);
  const [trailMessage, setTrailMessage] = useState<string | null>(null);
  const [selectedTrailPoint, setSelectedTrailPoint] = useState<
    (TrailPointDetails & { latitude: number; longitude: number }) | null
  >(null);

  // Places (Private + Group-Shared)
  const [places, setPlaces] = useState<GroupPlace[]>([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [placeTransitions, setPlaceTransitions] = useState<PlaceTransitionEvent[]>([]);
  const groupCacheRef = useRef(
    new GroupSnapshotCache<{
      locations?: LocationBroadcast[];
      messages?: ClientChatMessage[];
      readCursors?: GroupChatReadCursor[];
      places?: GroupPlace[];
      placeTransitions?: PlaceTransitionEvent[];
    }>(),
  );
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [placeFormOpen, setPlaceFormOpen] = useState(false);
  const [placeName, setPlaceName] = useState('');
  const [placeRadius, setPlaceRadius] = useState<number>(150);
  const [placeScopeGroupId, setPlaceScopeGroupId] = useState<string>('private');
  const [placeDraftCoord, setPlaceDraftCoord] = useState<{ latitude: number; longitude: number } | null>(
    null,
  );
  const [pickingPlaceCoords, setPickingPlaceCoords] = useState(false);
  const [placeBusy, setPlaceBusy] = useState(false);
  const [deletingPlaceId, setDeletingPlaceId] = useState<string | null>(null);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [placeSuccess, setPlaceSuccess] = useState<string | null>(null);

  // Camera & Compass bearing
  const [mapBearing, setMapBearing] = useState(0);
  const mapBearingRef = useRef(0);
  const cameraViewRef = useRef<{ center: [number, number]; zoom: number; bearing: number }>({
    center: [13.4448, 52.5069],
    zoom: 11,
    bearing: 0,
  });
  const [viewportHydrated, setViewportHydrated] = useState(false);
  const hasSavedViewportRef = useRef(false);
  const hasAutoFramedRef = useRef(false);
  const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedMemberIdRef = useRef<string | null>(selectedMemberId);
  selectedMemberIdRef.current = selectedMemberId;
  const activeGroupIdRef = useRef<string>(activeGroupId);
  activeGroupIdRef.current = activeGroupId;

  // Permissions Prompt & workspace feedback
  const [hubStatusMsg, setHubStatusMsg] = useState<string | null>(null);
  const [updateCheckState, setUpdateCheckState] = useState<
    'idle' | 'checking' | 'latest' | 'behind' | 'error'
  >('idle');

  useEffect(() => {
    if (!hubStatusMsg && updateCheckState !== 'latest' && updateCheckState !== 'error') {
      return;
    }
    const timer = setTimeout(() => {
      setHubStatusMsg(null);
      setUpdateCheckState((prev) =>
        prev === 'latest' || prev === 'error' ? 'idle' : prev,
      );
    }, 5000);
    return () => clearTimeout(timer);
  }, [hubStatusMsg, updateCheckState]);
  const [locationPromptOpen, setLocationPromptOpen] = useState(false);
  const [locationPromptBusy, setLocationPromptBusy] = useState<'always' | 'once' | null>(null);
  const [locationPromptMsg, setLocationPromptMsg] = useState<string | null>(null);
  const promptedFirstTimeRef = useRef(false);

  const [appVersionInfo, setAppVersionInfo] = useState<AppVersionInfo | null>(null);
  const [dismissedAppUpdateVersion, setDismissedAppUpdateVersion] = useState<string | null>(null);
  const alertedUpdateVersionRef = useRef<string | null>(null);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [joinQrOpen, setJoinQrOpen] = useState(false);
  const [joinIsPrompt, setJoinIsPrompt] = useState(false);
  const [invitePromptDismissed, setInvitePromptDismissed] = useState(false);
  const [qrScanning, setQrScanning] = useState(false);
  const [qrPasteInput, setQrPasteInput] = useState('');
  const [qrPreview, setQrPreview] = useState<{
    token: string;
    groupId: string;
    groupName: string;
    assignedRole: GroupRole;
    valid: boolean;
  } | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);

  const [userProfile, setUserProfile] = useState(config.user);
  const [accountOpen, setAccountOpen] = useState(false);
  const [editUsername, setEditUsername] = useState(config.user?.username ?? '');
  const [editEmail, setEditEmail] = useState(config.user?.email ?? '');
  const [editAvatarUrl, setEditAvatarUrl] = useState(config.user?.avatarUrl ?? '');
  const [editHaloColor, setEditHaloColor] = useState<string | null>(config.user?.haloColor ?? null);
  const [editFuzzCircleColor, setEditFuzzCircleColor] = useState<string | null>(
    config.user?.fuzzCircleColor ?? null,
  );
  const [colorPickerTarget, setColorPickerTarget] = useState<'halo' | 'fuzz' | null>(null);
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [recoveryEmailInput, setRecoveryEmailInput] = useState(config.user?.recoveryEmail ?? '');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [recoveryCodeSentTo, setRecoveryCodeSentTo] = useState<string | null>(null);
  const [recoveryAction, setRecoveryAction] = useState<'send' | 'verify' | 'clear' | null>(null);
  const recoveryBusy = recoveryAction !== null;
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);

  const [privacySavingMode, setPrivacySavingMode] = useState<PrivacyMode | null>(null);
  const [syncingBusy, setSyncingBusy] = useState(false);
  const [cachingOffline, setCachingOffline] = useState(false);
  const [cacheInfo, setCacheInfo] = useState<OfflineCacheInfo | null>(null);
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const [offlineMessage, setOfflineMessage] = useState<string | null>(null);
  const [estimatedRegionBytes, setEstimatedRegionBytes] = useState<number | null>(null);
  const [estimatingSize, setEstimatingSize] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<OfflineDownloadProgress | null>(null);
  const [offlineAutoUpdateDaily, setOfflineAutoUpdateDaily] = useState(false);
  const offlineAutoUpdateAttemptedRef = useRef(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareLinks, setShareLinks] = useState<LocationShareLinkItem[]>([]);
  const [shareLinksLoading, setShareLinksLoading] = useState(false);
  const [shareLinksLoaded, setShareLinksLoaded] = useState(false);
  const [shareDurationMinutes, setShareDurationMinutes] = useState(60);
  const [shareLabelInput, setShareLabelInput] = useState('');
  const [shareAllowMutual, setShareAllowMutual] = useState(true);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const [tracking, setTracking] = useState(false);
  const [selfCoord, setSelfCoord] = useState<[number, number] | null>(null);
  const [presenceNowMs, setPresenceNowMs] = useState(() => Date.now());
  const [labelLanguage, setLabelLanguage] = useState<MapLabelLanguage>('en');
  const [showTerminator, setShowTerminator] = useState(true);
  const [terminatorTick, setTerminatorTick] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [queuedMomentCount, setQueuedMomentCount] = useState(0);
  const [localPmtilesUri, setLocalPmtilesUri] = useState<string | null>(null);
  const [mapRegions, setMapRegions] = useState<MapRegion[]>([]);
  const [mapRegionsLoaded, setMapRegionsLoaded] = useState(false);
  const [tileDownloadPolicy, setTileDownloadPolicy] = useState<'auto' | 'manual' | 'disabled'>('auto');
  const [shareLinksEnabled, setShareLinksEnabled] = useState(true);
  const [myTileRequestStatus, setMyTileRequestStatus] = useState<{
    hasRequested: boolean;
    status: 'PENDING' | 'APPROVED' | 'DENIED' | null;
  }>({ hasRequested: false, status: null });
  const [activeMapJob, setActiveMapJob] = useState<MapDownloadJob | null>(null);
  const [dismissedUncoveredKey, setDismissedUncoveredKey] = useState<string | null>(null);
  const [permissionInfo, setPermissionInfo] = useState<LocationPermissionResult | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const mapViewRef = useRef<MapRef | null>(null);
  const cameraRef = useRef<CameraRef | null>(null);
  const [mapPlaceFeatures, setMapPlaceFeatures] = useState<
    Array<{
      kind: ClusterGeoCandidate['kind'];
      label: string;
      localLabel: string;
      lon: number;
      lat: number;
    }>
  >([]);
  const chatScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const chatSnapGroupIdRef = useRef<string | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId],
  );

  const adminGroups = useMemo(
    () => groups.filter((g) => g.myRole === 'ADMIN'),
    [groups],
  );

  const handleOpenCoordsInDefaultMaps = useCallback(
    async (latitude: number, longitude: number, label: string) => {
      const urls = buildExternalMapsUrls({
        latitude,
        longitude,
        label,
        platformOs: Platform.OS,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        isNativeApp: true,
      });
      try {
        const canOpenPrimary = await Linking.canOpenURL(urls.primaryUrl);
        await Linking.openURL(canOpenPrimary ? urls.primaryUrl : urls.fallbackUrl);
      } catch {
        try {
          await Linking.openURL(urls.fallbackUrl);
        } catch (err) {
          Alert.alert('Unable to Open Maps', formatUserError(err, 'Could not open external Maps app'));
        }
      }
    },
    [],
  );

  const handleOpenInDefaultMaps = useCallback(
    (loc: LocationBroadcast) => {
      const label = loc.isFuzzed ? `${loc.username} (~1km)` : loc.username;
      return handleOpenCoordsInDefaultMaps(loc.latitude, loc.longitude, label);
    },
    [handleOpenCoordsInDefaultMaps],
  );

  const refreshShareLinks = useCallback(async () => {
    if (!serverUrl || !accessToken) return;
    if (!shareLinksLoaded) {
      setShareLinksLoading(true);
    }
    try {
      const list = await listMobileShareLinks(serverUrl, accessToken);
      setShareLinks(list);
      setShareLinksLoaded(true);
    } catch {
      // ignore background refresh error
    } finally {
      setShareLinksLoading(false);
    }
  }, [serverUrl, accessToken, shareLinksLoaded]);

  const handleOpenShareLinksModal = useCallback(() => {
    setMenuOpen(false);
    setShareError(null);
    setShareModalOpen(true);
    void refreshShareLinks();
  }, [refreshShareLinks]);

  const handleCreateMobileShareLink = useCallback(async () => {
    if (!serverUrl || !accessToken || !activeGroup) return;
    setShareError(null);
    setShareBusy(true);
    try {
      const created = await createMobileShareLink(serverUrl, accessToken, {
        groupId: activeGroup.id,
        durationMinutes: shareDurationMinutes,
        label: shareLabelInput.trim() || undefined,
        allowGuestSharing: shareAllowMutual,
      });
      setShareLinks((prev) => [created, ...prev]);
      setShareLabelInput('');
    } catch (err) {
      setShareError(formatUserError(err, 'Failed to create share link'));
    } finally {
      setShareBusy(false);
    }
  }, [serverUrl, accessToken, activeGroup, shareDurationMinutes, shareLabelInput, shareAllowMutual]);

  const handleShareNativeLink = useCallback(
    async (item: LocationShareLinkItem) => {
      const url = resolveMobileShareUrl(serverUrl, item);
      try {
        await Share.share({
          message: item.label ? `${item.label}: ${url}` : url,
          url,
        });
      } catch (err) {
        setShareError(formatUserError(err, 'Unable to open share sheet'));
      }
    },
    [serverUrl],
  );

  const handleRevokeMobileShareLink = useCallback(
    async (token: string) => {
      if (!serverUrl || !accessToken) return;
      setShareError(null);
      setShareBusy(true);
      try {
        await revokeMobileShareLink(serverUrl, accessToken, token);
        setShareLinks((prev) => prev.filter((l) => l.token !== token));
      } catch (err) {
        setShareError(formatUserError(err, 'Failed to revoke share link'));
      } finally {
        setShareBusy(false);
      }
    },
    [serverUrl, accessToken],
  );

  useEffect(() => {
    const id = drawerHeightAnim.addListener(({ value }) => {
      drawerHeightValueRef.current = value;
    });
    return () => {
      drawerHeightAnim.removeListener(id);
    };
  }, [drawerHeightAnim]);

  const snapDrawer = useCallback(
    (target: DrawerSnap) => {
      drawerSnapRef.current = target;
      setDrawerSnap(target);
      const { peek, mid, expanded } = drawerBoundsRef.current;
      const toValue = target === 'peek' ? peek : target === 'mid' ? mid : expanded;
      Animated.spring(drawerHeightAnim, {
        toValue,
        tension: 68,
        friction: 11,
        useNativeDriver: false,
      }).start();
    },
    [drawerHeightAnim],
  );

  const drawerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 3,
        onPanResponderGrant: () => {
          drawerHeightAnim.stopAnimation((val) => {
            drawerHeightValueRef.current = val;
            dragStartHeightRef.current = val;
          });
        },
        onPanResponderMove: (_, gesture) => {
          const { peek, expanded } = drawerBoundsRef.current;
          const clamped = Math.min(expanded, Math.max(peek, dragStartHeightRef.current - gesture.dy));
          drawerHeightAnim.setValue(clamped);
        },
        onPanResponderRelease: (_, gesture) => {
          const { peek, mid, expanded } = drawerBoundsRef.current;
          const current = drawerHeightValueRef.current;
          if (Math.abs(gesture.dy) < 6 && Math.abs(gesture.dx) < 6) {
            snapDrawer(drawerSnapRef.current === 'peek' ? 'mid' : 'peek');
            return;
          }
          if (gesture.vy < -0.45) {
            snapDrawer(current < mid - 12 ? 'mid' : 'expanded');
            return;
          }
          if (gesture.vy > 0.45) {
            snapDrawer(current > mid + 12 ? 'mid' : 'peek');
            return;
          }
          const distances: Array<{ snap: DrawerSnap; d: number }> = [
            { snap: 'peek', d: Math.abs(current - peek) },
            { snap: 'mid', d: Math.abs(current - mid) },
            { snap: 'expanded', d: Math.abs(current - expanded) },
          ];
          distances.sort((a, b) => a.d - b.d);
          snapDrawer(distances[0].snap);
        },
      }),
    [drawerHeightAnim, snapDrawer],
  );

  const useCompositeServerTiles = useMemo(() => {
    const operational = mapRegions.filter((r) => !r.isStub);
    return operational.length > 1 || operational.some((r) => !r.isPrimary);
  }, [mapRegions]);

  const mapStyle = useMemo(
    () =>
      buildMobileMapStyle(
        serverUrl,
        localPmtilesUri,
        labelLanguage,
        useCompositeServerTiles,
        resolvedMapTheme,
        mobileTokens.mapOpacity,
      ),
    [
      serverUrl,
      localPmtilesUri,
      labelLanguage,
      useCompositeServerTiles,
      resolvedMapTheme,
      mobileTokens.mapOpacity,
    ],
  );

  const refreshMapPlaceFeatures = useCallback(async () => {
    const mapInstance = mapViewRef.current;
    if (!mapInstance) return;
    try {
      const features = await mapInstance.queryRenderedFeatures({
        layers: ['places-cities', 'places-neighborhoods'],
      });
      if (!Array.isArray(features)) return;
      const parsed: Array<{
        kind: ClusterGeoCandidate['kind'];
        label: string;
        localLabel: string;
        lon: number;
        lat: number;
      }> = [];
      for (const f of features) {
        const props = (f.properties ?? undefined) as Record<string, unknown> | undefined;
        const kind = normalizeProtomapsPlaceKind(props?.kind);
        if (!kind) continue;
        const geom = f.geometry;
        if (!geom || geom.type !== 'Point' || !Array.isArray(geom.coordinates)) continue;
        const lon = Number(geom.coordinates[0]);
        const lat = Number(geom.coordinates[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const en = typeof props?.['name:en'] === 'string' ? props['name:en'].trim() : '';
        const local = typeof props?.name === 'string' ? props.name.trim() : '';
        if (!en && !local) continue;
        parsed.push({
          kind,
          label: en || local,
          localLabel: local || en,
          lon,
          lat,
        });
      }
      setMapPlaceFeatures(parsed);
    } catch {
      // Style may not be finished loading yet; country polygon lookup handles zoomed-out labels immediately.
    }
  }, []);

  const refreshQueueCount = useCallback(async () => {
    const cnt = await getPendingLocationCount();
    setQueuedCount(cnt);
  }, []);

  useEffect(() => {
    void Promise.all([
      getLocationPermissionStatus(),
      getBackgroundTrackingEnabled().catch(() => false),
      isBackgroundTrackingActive().catch(() => false),
    ])
      .then(async ([perm, trackingEnabled, active]) => {
        setPermissionInfo(perm);
        if (perm.level === 'denied' && !promptedFirstTimeRef.current) {
          promptedFirstTimeRef.current = true;
          setLocationPromptOpen(true);
        }
        if (perm.level === 'always' && trackingEnabled) {
          const started = await startBackgroundTracking().catch(() => null);
          if (started) {
            setPermissionInfo(started.permission);
            setTracking(true);
            return;
          }
        }
        setTracking(active);
      })
      .catch(() => {});
    void getCachedRegionPmtilesInfo()
      .then((info) => {
        setCacheInfo(info);
        setLocalPmtilesUri(info.exists ? info.uri : null);
      })
      .catch(() => {
        void getCachedRegionPmtilesUri().then(setLocalPmtilesUri).catch(() => {});
      });
    void refreshQueueCount().catch(() => {});
    void getMapThemePreference()
      .then((pref) => {
        setMapThemePreference(pref);
        onThemePreferenceChange?.(pref);
      })
      .catch(() => {});
    void getShowTerminatorPreference()
      .then((enabled) => setShowTerminator(enabled))
      .catch(() => {});
  }, [onThemePreferenceChange, refreshQueueCount]);

  const customizationUserId = userProfile?.id ?? config.user?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    void getUserCustomization(customizationUserId)
      .then((loaded) => {
        if (!cancelled) setCustomization(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [customizationUserId]);

  const updateCustomization = useCallback(
    (updater: (prev: UserCustomization) => UserCustomization) => {
      setCustomization((prev) => {
        const next = parseUserCustomization(JSON.stringify(updater(prev)));
        if (customizationUserId) {
          void saveUserCustomization(customizationUserId, next).catch(() => {});
        }
        return next;
      });
    },
    [customizationUserId],
  );

  const resetCustomization = useCallback(() => {
    setCustomization(DEFAULT_USER_CUSTOMIZATION);
    if (customizationUserId) {
      void clearUserCustomization(customizationUserId).catch(() => {});
    }
  }, [customizationUserId]);

  useEffect(() => {
    if (!showTerminator) return;
    const timer = setInterval(() => {
      setTerminatorTick((t) => t + 1);
    }, 60_000);
    return () => clearInterval(timer);
  }, [showTerminator]);

  useEffect(() => {
    if (!chatOpen) {
      chatSnapGroupIdRef.current = null;
      return;
    }
    const isGroupSwitchOrOpen = chatSnapGroupIdRef.current !== activeGroupId;
    if (isGroupSwitchOrOpen) {
      chatSnapGroupIdRef.current = activeGroupId;
      chatScrollRef.current?.scrollToEnd({ animated: false });
      const raf = requestAnimationFrame(() => {
        chatScrollRef.current?.scrollToEnd({ animated: false });
      });
      return () => cancelAnimationFrame(raf);
    }
    const timer = setTimeout(() => {
      chatScrollRef.current?.scrollToEnd({ animated: false });
    }, 40);
    return () => clearTimeout(timer);
  }, [chatOpen, activeGroupId, messages.length]);

  const chatMessagesById = useMemo(
    () => new globalThis.Map(messages.map((m) => [m.id, m])),
    [messages],
  );

  useEffect(() => {
    if (!chatOpen || !activeGroup || !serverUrl || !accessToken) return;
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
      void fetch(`${serverUrl}/api/realtime/groups/${activeGroup.id}/messages/read`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ lastReadMessageId: latestServerMsg.id }),
      }).catch(() => {});
    }
  }, [chatOpen, activeGroup, serverUrl, accessToken, messages]);

  const chatDisplayItems = useMemo(
    () => groupChatMessagesForDisplay(messages, userProfile?.id),
    [messages, userProfile?.id],
  );

  const checkServerAppVersion = useCallback(
    async (manual = false) => {
      if (!serverUrl) return;
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const info = await checkMobileAppVersion(
        serverUrl,
        INSTALLED_APP_VERSION,
        platform,
      ).catch(() => null);
      if (!info) {
        if (manual) {
          setUpdateCheckState('error');
          setHubStatusMsg('Unable to check app updates right now.');
        }
        return null;
      }
      setAppVersionInfo(info);
      if (info.updateAvailable) {
        setUpdateCheckState('behind');
        if (manual) {
          setHubStatusMsg(
            `v${INSTALLED_APP_VERSION} → v${info.latestMobileVersion}`,
          );
        }
        if (alertedUpdateVersionRef.current !== info.latestMobileVersion || manual) {
          alertedUpdateVersionRef.current = info.latestMobileVersion;
          const notice = formatAppUpdateNotice(info, INSTALLED_APP_VERSION);
          Alert.alert(notice.title, notice.body, [
            ...(info.updateRequired ? [] : [{ text: 'Later', style: 'cancel' as const }]),
            ...(info.downloadUrl
              ? [
                  {
                    text: 'Download Update',
                    onPress: () => {
                      void Linking.openURL(info.downloadUrl!).catch(() => {});
                    },
                  },
                ]
              : []),
          ]);
        }
      } else if (manual) {
        setUpdateCheckState('latest');
        setHubStatusMsg('You are in the latest version');
      }
      return info;
    },
    [serverUrl],
  );

  const fetchPlacesSnapshot = useCallback(
    async (groupId?: string, shouldApply?: () => boolean) => {
      if (!serverUrl || !accessToken) return;
      const qs = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
      const res = await fetch(`${serverUrl}/api/realtime/places${qs}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        places?: GroupPlace[];
        recentTransitions?: PlaceTransitionEvent[];
      };
      if (shouldApply && !shouldApply()) return;
      const nextPlaces = data.places ?? [];
      setPlaces(nextPlaces);
      if (data.recentTransitions) {
        setPlaceTransitions(data.recentTransitions);
      }
      if (groupId) {
        groupCacheRef.current.patch(groupId, {
          places: nextPlaces,
          placeTransitions: data.recentTransitions,
        });
      }
    },
    [serverUrl, accessToken],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setPresenceNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const persistCurrentViewport = useCallback(() => {
    const uid = userProfile?.id ?? config.user?.id ?? null;
    if (!uid) return;
    const cam = cameraViewRef.current;
    void saveSavedMapViewport(
      {
        center: cam.center,
        zoom: cam.zoom,
        bearing: cam.bearing,
        focusedUserId: selectedMemberIdRef.current,
        activeGroupId: activeGroupIdRef.current || null,
      },
      uid,
    ).catch(() => {});
  }, [userProfile?.id, config.user?.id]);

  const schedulePersistViewport = useCallback(() => {
    if (viewportSaveTimerRef.current) {
      clearTimeout(viewportSaveTimerRef.current);
    }
    viewportSaveTimerRef.current = setTimeout(() => {
      viewportSaveTimerRef.current = null;
      persistCurrentViewport();
    }, 350);
  }, [persistCurrentViewport]);

  useEffect(() => {
    let active = true;
    const uid = userProfile?.id ?? config.user?.id ?? null;
    void getSavedMapViewport(uid)
      .then((saved) => {
        if (!active) return;
        if (saved) {
          hasSavedViewportRef.current = true;
          hasAutoFramedRef.current = true;
          cameraViewRef.current = {
            center: saved.center,
            zoom: saved.zoom,
            bearing: saved.bearing,
          };
          const norm = normalizeBearingDegrees(saved.bearing);
          mapBearingRef.current = norm;
          setMapBearing(norm);
          if (saved.focusedUserId) {
            setSelectedMemberId(saved.focusedUserId);
          }
          if (saved.activeGroupId && !activeGroupIdRef.current) {
            setActiveGroupId(saved.activeGroupId);
          }
          cameraRef.current?.jumpTo({
            center: saved.center,
            zoom: saved.zoom,
            bearing: saved.bearing,
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setViewportHydrated(true);
      });
    return () => {
      active = false;
    };
  }, [userProfile?.id, config.user?.id]);

  useEffect(() => {
    if (!viewportHydrated) return;
    persistCurrentViewport();
  }, [viewportHydrated, selectedMemberId, activeGroupId, persistCurrentViewport]);

  useEffect(() => {
    return () => {
      if (viewportSaveTimerRef.current) {
        clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = null;
      }
      persistCurrentViewport();
    };
  }, [persistCurrentViewport]);

  const handleFitAllMembers = useCallback(() => {
    hasAutoFramedRef.current = true;
    if (locations.length >= 2) {
      let minLon = Infinity;
      let maxLon = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const loc of locations) {
        if (loc.longitude < minLon) minLon = loc.longitude;
        if (loc.longitude > maxLon) maxLon = loc.longitude;
        if (loc.latitude < minLat) minLat = loc.latitude;
        if (loc.latitude > maxLat) maxLat = loc.latitude;
      }
      if (Number.isFinite(minLon) && Number.isFinite(minLat)) {
        const lonSpan = Math.max(0.002, maxLon - minLon);
        const latSpan = Math.max(0.002, maxLat - minLat);
        cameraRef.current?.fitBounds(
          [
            minLon - lonSpan * 0.08,
            minLat - latSpan * 0.08,
            maxLon + lonSpan * 0.08,
            maxLat + latSpan * 0.08,
          ],
          {
            padding: { top: 96, right: 64, bottom: 220, left: 64 },
            duration: 650,
          },
        );
      }
    } else if (locations.length === 1) {
      cameraRef.current?.flyTo({
        center: [locations[0].longitude, locations[0].latitude],
        zoom: 13.5,
        duration: 650,
      });
    } else if (selfCoord) {
      cameraRef.current?.flyTo({
        center: selfCoord,
        zoom: 14.5,
        duration: 650,
      });
    }
  }, [locations, selfCoord]);

  useEffect(() => {
    if (!viewportHydrated || hasSavedViewportRef.current || hasAutoFramedRef.current) return;
    if (locations.length > 0 || selfCoord) {
      handleFitAllMembers();
    }
  }, [viewportHydrated, locations, selfCoord, handleFitAllMembers]);

  const flushQueuedMomentsIfPossible = useCallback(async () => {
    if (!serverUrl || !accessToken) return;
    try {
      const pending = await getPendingMomentCount();
      setQueuedMomentCount(pending);
      if (pending === 0) return;
      const res = await flushOfflineMoments({
        serverUrl,
        accessToken,
        onUploaded: (snippet) => {
          const currentGroupId = activeGroupIdRef.current;
          if (currentGroupId && snippet.groupIds.includes(currentGroupId)) {
            setLocationVideos((prev) =>
              prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
            );
            setTrailsMoments((prev) =>
              prev.some((v) => v.id === snippet.id) ? prev : [snippet, ...prev],
            );
          }
        },
      });
      setQueuedMomentCount(res.remaining);
      if (res.uploaded > 0) {
        setHubStatusMsg(
          `Uploaded ${res.uploaded} queued ${res.uploaded === 1 ? 'moment' : 'moments'}.`,
        );
      }
    } catch {
      // Leave queued on device until next reconnect
    }
  }, [serverUrl, accessToken]);

  useEffect(() => {
    void checkServerAppVersion(false);
    void authedFetch('/api/auth/me').catch(() => {});
    void flushQueuedMomentsIfPossible();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        persistCurrentViewport();
      } else if (nextState === 'active') {
        void checkServerAppVersion(false);
        void authedFetch('/api/auth/me').catch(() => {});
        void getLocationPermissionStatus().then(setPermissionInfo).catch(() => {});
        void flushQueuedMomentsIfPossible();
      }
    });
    return () => sub.remove();
  }, [checkServerAppVersion, persistCurrentViewport, flushQueuedMomentsIfPossible]);

  const fetchGroups = useCallback(async () => {
    if (!serverUrl || !accessToken) return;
    const res = await fetch(`${serverUrl}/api/auth/groups`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json()) as { groups?: GroupSummary[] };
    const list = data.groups ?? [];
    setGroups(list);
    setGroupsLoaded(true);
    if (list.length > 0 && !activeGroupId) {
      setActiveGroupId(list[0].id);
      void saveStoredConfig({ activeGroupId: list[0].id });
    }
  }, [serverUrl, accessToken, activeGroupId]);

  useEffect(() => {
    if (!serverUrl || !accessToken) return;
    void fetch(`${serverUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { user?: MobileStoredConfig['user'] } | null) => {
        if (!data?.user) return;
        setUserProfile(data.user);
        setEditUsername(data.user.username);
        setEditEmail(data.user.email);
        setEditAvatarUrl(data.user.avatarUrl ?? '');
        setEditHaloColor(data.user.haloColor ?? null);
        setEditFuzzCircleColor(data.user.fuzzCircleColor ?? null);
        void saveStoredConfig({ user: data.user });
      })
      .catch(() => {});

    void fetchGroups().catch(() => {});
    void fetch(`${serverUrl}/api/maps/regions`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            regions?: MapRegion[];
            jobs?: MapDownloadJob[];
            tileDownloadPolicy?: 'auto' | 'manual' | 'disabled';
            featurePolicies?: { shareLinksEnabled?: boolean; tileDownloadPolicy?: 'auto' | 'manual' | 'disabled' };
          } | null,
        ) => {
          if (!data) return;
          if (data.regions) {
            setMapRegions(data.regions);
            setMapRegionsLoaded(true);
          }
          if (data.tileDownloadPolicy) {
            setTileDownloadPolicy(data.tileDownloadPolicy);
          } else if (data.featurePolicies?.tileDownloadPolicy) {
            setTileDownloadPolicy(data.featurePolicies.tileDownloadPolicy);
          }
          if (typeof data.featurePolicies?.shareLinksEnabled === 'boolean') {
            setShareLinksEnabled(data.featurePolicies.shareLinksEnabled);
          }
          const running = data.jobs?.find(
            (j) => j.status === 'queued' || j.status === 'resolving' || j.status === 'downloading',
          );
          if (running) setActiveMapJob(running);
        },
      )
      .catch(() => {});

    void fetch(`${serverUrl}/api/maps/requests/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            hasRequested?: boolean;
            request?: { status?: 'PENDING' | 'APPROVED' | 'DENIED' } | null;
          } | null,
        ) => {
          if (!data) return;
          setMyTileRequestStatus({
            hasRequested: Boolean(data.hasRequested),
            status: data.request?.status ?? null,
          });
        },
      )
      .catch(() => {});
  }, [serverUrl, accessToken, fetchGroups]);

  useEffect(() => {
    if (!serverUrl || !accessToken || !activeMapJob) return;
    if (activeMapJob.status === 'completed' || activeMapJob.status === 'failed') return;
    const timer = setInterval(() => {
      void fetch(`${serverUrl}/api/maps/jobs/${activeMapJob.id}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { job?: MapDownloadJob } | null) => {
          if (!data?.job) return;
          setActiveMapJob(data.job);
          if (data.job.status === 'completed') {
            setHubStatusMsg(`Map ready: ${data.job.cityName}`);
            setActiveMapJob(null);
            void fetch(`${serverUrl}/api/maps/regions`)
              .then((rr) => (rr.ok ? rr.json() : null))
              .then((rdata: { regions?: MapRegion[] } | null) => {
                if (rdata?.regions) setMapRegions(rdata.regions);
              })
              .catch(() => {});
          } else if (data.job.status === 'failed') {
            setHubStatusMsg(data.job.error ?? 'City map download failed');
            setActiveMapJob(null);
          }
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [serverUrl, accessToken, activeMapJob]);

  useEffect(() => {
    if (
      groupsLoaded &&
      groups.length === 0 &&
      userProfile?.role !== 'HOST_ADMIN' &&
      !invitePromptDismissed &&
      !joinQrOpen
    ) {
      setJoinIsPrompt(true);
      setJoinQrOpen(true);
    }
  }, [groupsLoaded, groups.length, userProfile?.role, invitePromptDismissed, joinQrOpen]);

  useEffect(() => {
    if (!serverUrl || !accessToken) return;
    const socket = io(serverUrl, {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    const handleRemoteAccountRemoval = async (
      reason = 'Your account was removed from the server by an administrator.',
    ) => {
      await stopBackgroundTracking().catch(() => {});
      await clearSessionConfig();
      Vibration.vibrate(180);
      void sendLocalNotification('Account Removed', reason);
      onSignedOut(reason);
    };

    socket.on('connect', () => {
      void checkServerAppVersion(false);
      void flushQueuedMomentsIfPossible();
    });

    socket.on('connect_error', (err) => {
      if (err instanceof Error && err.message === 'ACCOUNT_REMOVED') {
        void handleRemoteAccountRemoval();
      }
    });

    socket.on('account:removed', (evt: { reason?: string }) => {
      void handleRemoteAccountRemoval(evt?.reason);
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
        if (evt.userId === userProfile?.id) {
          setGroups((prev) =>
            prev.map((g) => (g.id === evt.groupId ? { ...g, myPrivacy: evt.privacy } : g)),
          );
        }
      },
    );

    socket.on('place:transition', (evt: PlaceTransitionEvent) => {
      setPlaceTransitions((prev) => {
        if (activeGroup && evt.groupId !== activeGroup.id) return prev;
        if (evt.id && prev.some((e) => e.id === evt.id)) return prev;
        return [evt, ...prev].slice(0, 30);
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
      if (msg.senderId === userProfile?.id) return;
      if (notifiedMsgIdsRef.current.has(msg.id)) return;
      notifiedMsgIdsRef.current.add(msg.id);

      if (!chatOpenRef.current) {
        setUnreadChatCount((c) => c + 1);
        setChatBanner(msg);
        if (chatBannerTimerRef.current) {
          clearTimeout(chatBannerTimerRef.current);
        }
        chatBannerTimerRef.current = setTimeout(() => {
          setChatBanner((prev) => (prev?.id === msg.id ? null : prev));
        }, 5500);
      }
    });

    socket.on('chat:read_updated', (cursor: GroupChatReadCursor) => {
      if (activeGroup && cursor.groupId !== activeGroup.id) return;
      setReadCursors((prev) => mergeChatReadCursor(prev, cursor));
    });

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
        setMessages((prev) =>
          prev.map((m) =>
            m.senderId === evt.userId
              ? { ...m, senderUsername: evt.username, senderAvatarUrl: evt.avatarUrl }
              : m,
          ),
        );
        if (userProfile?.id === evt.userId) {
          const updated = {
            ...userProfile,
            username: evt.username,
            avatarUrl: evt.avatarUrl,
            haloColor: evt.haloColor ?? null,
            fuzzCircleColor: evt.fuzzCircleColor ?? null,
          };
          setUserProfile(updated);
          void saveStoredConfig({ user: updated });
        }
      },
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [serverUrl, accessToken, activeGroup, userProfile, checkServerAppVersion, onSignedOut]);

  useEffect(() => {
    setUnreadChatCount(0);
    setChatBanner(null);
    setSelectedMemberId(null);
    setActiveTrailUserId(null);
    setMemberTrailPoints([]);
    setMemberMatchedTrails([]);
    setTrailsMeta(null);
    setFocusedTrip(null);
    setTrailMessage(null);
    setPendingAttachments([]);
    setTrailsMoments([]);
    trailFetchSeqRef.current += 1;
    setTrailBusy(false);

    if (!serverUrl || !accessToken) return;
    if (!activeGroup) {
      setLocations([]);
      setLocationsLoading(false);
      setLocationVideos([]);
      setMessages([]);
      setMessagesLoading(false);
      setPlaceTransitions([]);
      setPlacesLoading(true);
      let cancelledNoGroup = false;
      void fetchPlacesSnapshot(undefined, () => !cancelledNoGroup)
        .catch(() => {})
        .finally(() => {
          if (!cancelledNoGroup) setPlacesLoading(false);
        });
      return () => {
        cancelledNoGroup = true;
      };
    }

    const groupId = activeGroup.id;
    socketRef.current?.emit('group:join', groupId);
    setPlaceScopeGroupId(activeGroup.myRole === 'ADMIN' ? groupId : 'private');

    const cached = groupCacheRef.current.get(groupId);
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

    void fetch(`${serverUrl}/api/realtime/groups/${groupId}/locations`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => r.json())
      .then((d: { locations?: LocationBroadcast[] }) => {
        if (cancelled) return;
        const locs = d.locations ?? [];
        groupCacheRef.current.patch(groupId, { locations: locs });
        setLocations(locs);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLocationsLoading(false);
      });

    void fetch(`${serverUrl}/api/realtime/groups/${groupId}/messages`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => r.json())
      .then((d: { messages?: ChatMessage[]; readCursors?: GroupChatReadCursor[] }) => {
        if (cancelled) return;
        const msgs: ClientChatMessage[] = (d.messages ?? []).map((m) => ({
          ...m,
          deliveryState: 'sent',
        }));
        const cursors = d.readCursors ?? [];
        groupCacheRef.current.patch(groupId, { messages: msgs, readCursors: cursors });
        setMessages(msgs);
        setReadCursors(cursors);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });

    void fetchPlacesSnapshot(groupId, () => !cancelled)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPlacesLoading(false);
      });

    void fetch(`${serverUrl}/api/realtime/groups/${groupId}/location-videos`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((r) => (r.ok ? r.json() : { snippets: [] }))
      .then((d: { snippets?: LocationVideoSnippet[] }) => {
        if (!cancelled) setLocationVideos(d.snippets ?? []);
      })
      .catch(() => {
        if (!cancelled) setLocationVideos([]);
      });

    return () => {
      cancelled = true;
    };
  }, [serverUrl, accessToken, activeGroup, fetchPlacesSnapshot]);

  async function captureFocusAndSyncPosition(): Promise<{ flushed: number; remaining: number } | null> {
    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    }).catch(() => Location.getLastKnownPositionAsync().catch(() => null));
    if (!pos) return null;

    const coord: [number, number] = [pos.coords.longitude, pos.coords.latitude];
    setSelfCoord(coord);
    cameraRef.current?.flyTo({ center: coord, zoom: 15, duration: 700 });

    const rawHeading = pos.coords.heading;
    await enqueueLocationPoints([
      {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        altitude: pos.coords.altitude ?? null,
        accuracy:
          typeof pos.coords.accuracy === 'number' && pos.coords.accuracy >= 0
            ? pos.coords.accuracy
            : null,
        speed: pos.coords.speed !== null && pos.coords.speed >= 0 ? pos.coords.speed : null,
        heading:
          typeof rawHeading === 'number' &&
          Number.isFinite(rawHeading) &&
          rawHeading >= 0 &&
          rawHeading <= 360
            ? rawHeading
            : null,
        batteryLevel: null,
        recordedAt: new Date(pos.timestamp || Date.now()).toISOString(),
      },
    ]);
    const result = await flushOfflineLocations(serverUrl, accessToken);
    void syncAdaptiveTrackingForPosition(pos.coords.latitude, pos.coords.longitude);
    void syncRecoveryGeofenceForPosition(pos.coords.latitude, pos.coords.longitude);
    await refreshQueueCount();
    return result;
  }

  async function handlePinLocationPress() {
    if (syncingBusy) return;
    const perm = await getLocationPermissionStatus().catch(() => permissionInfo);
    if (perm) setPermissionInfo(perm);

    if (!perm || perm.level !== 'always') {
      setLocationPromptMsg(null);
      setLocationPromptOpen(true);
      return;
    }

    setSyncingBusy(true);
    try {
      if (!tracking) {
        const started = await startBackgroundTracking().catch(() => null);
        if (started) {
          setPermissionInfo(started.permission);
          setTracking(true);
        }
      }
      await withMinDelay(captureFocusAndSyncPosition(), 420);
    } catch {
      await refreshQueueCount();
    } finally {
      setSyncingBusy(false);
    }
  }

  async function handleGrantAlwaysLocation() {
    setLocationPromptBusy('always');
    setLocationPromptMsg(null);
    try {
      const perm = await requestLocationPermissionsOnLaunch();
      setPermissionInfo(perm);
      if (perm.level === 'always') {
        const started = await startBackgroundTracking();
        setTracking(true);
        setPermissionInfo(started.permission);
        setLocationPromptOpen(false);
        await captureFocusAndSyncPosition().catch(() => null);
      } else if (perm.level === 'foreground') {
        setLocationPromptMsg(
          'Your phone granted "While Using App". For continuous background sharing, choose "Allow all the time" in Settings.',
        );
        await captureFocusAndSyncPosition().catch(() => null);
      } else {
        setLocationPromptMsg('Location permission is required to find your pin.');
      }
    } catch (err) {
      setLocationPromptMsg(formatUserError(err, 'Unable to update location permission'));
    } finally {
      setLocationPromptBusy(null);
    }
  }

  async function handleGrantOneTimeLocation() {
    setLocationPromptBusy('once');
    setLocationPromptMsg(null);
    try {
      const fg = await Location.requestForegroundPermissionsAsync();
      const updatedPerm = await getLocationPermissionStatus().catch(() => ({
        level: fg.status === 'granted' ? ('foreground' as const) : ('denied' as const),
        canAskAgain: Boolean(fg.canAskAgain ?? true),
        label:
          fg.status === 'granted'
            ? 'Location Permission: While Using App (Test)'
            : 'Location Permission: Not Granted',
      }));
      setPermissionInfo(updatedPerm);
      if (fg.status !== 'granted') {
        setLocationPromptMsg('Foreground permission was denied. Please allow location to test.');
        return;
      }
      setLocationPromptOpen(false);
      await captureFocusAndSyncPosition().catch(() => null);
    } catch (err) {
      setLocationPromptMsg(formatUserError(err, 'Unable to capture test location'));
    } finally {
      setLocationPromptBusy(null);
    }
  }

  async function handleToggleTracking() {
    try {
      if (tracking) {
        await stopBackgroundTracking();
        setTracking(false);
        setHubStatusMsg('Live GPS sharing paused');
      } else {
        const started = await startBackgroundTracking();
        setPermissionInfo(started.permission);
        setTracking(true);
        setHubStatusMsg(
          started.mode === 'background'
            ? 'Background GPS sharing active (Allow All the Time)'
            : 'Foreground GPS sharing active (While Using App)',
        );
        const synced = await captureFocusAndSyncPosition().catch(() => null);
        if (!synced) {
          void sendPresenceHeartbeat('active');
        }
      }
    } catch (err) {
      setHubStatusMsg(formatUserError(err, 'Unable to toggle GPS sharing'));
    }
  }

  async function handlePrivacyChange(mode: PrivacyMode) {
    if (!activeGroup || privacySavingMode) return;
    setPrivacySavingMode(mode);
    setHubStatusMsg(null);
    try {
      await withMinDelay(async () => {
        const res = await authedFetch(`/api/auth/groups/${activeGroup.id}/privacy`, {
          method: 'PATCH',
          body: JSON.stringify({ privacy: mode }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      });
      setGroups((prev) =>
        prev.map((g) => (g.id === activeGroup.id ? { ...g, myPrivacy: mode } : g)),
      );
      setHubStatusMsg(`Sharing mode updated to ${mode} across devices.`);
    } catch (err) {
      setHubStatusMsg(formatUserError(err, 'Failed to switch sharing mode'));
    } finally {
      setPrivacySavingMode(null);
    }
  }

  const fetchGroupTrails = useCallback(
    async (
      range: MobileTrailsTimeRange,
      memberUserId: string | null,
      options: { fitOnLoad?: boolean } = {},
    ) => {
      if (!activeGroup || !serverUrl || !accessToken) return;
      const reqSeq = ++trailFetchSeqRef.current;
      const targetGroupId = activeGroup.id;
      setMemberTrailPoints([]);
      setMemberMatchedTrails([]);
      setTrailsMeta(null);
      setTrailBusy(true);
      setTrailMessage(null);
      setSelectedTrailPoint(null);
      try {
        const now = Date.now();
        let fromMs: number;
        let toMs: number;
        let limit = 2500;
        if (range.preset === 'custom') {
          if (range.customMode === 'day') {
            const s = new Date(`${range.customDay}T00:00:00`);
            const e = new Date(`${range.customDay}T23:59:59.999`);
            fromMs = Number.isNaN(s.getTime()) ? now - 86_400_000 : s.getTime();
            toMs = Number.isNaN(e.getTime()) ? now : e.getTime();
          } else {
            const s = new Date(`${range.customFrom}T00:00:00`);
            const e = new Date(`${range.customTo}T23:59:59.999`);
            fromMs = Number.isNaN(s.getTime()) ? now - 86_400_000 : s.getTime();
            toMs = Number.isNaN(e.getTime()) ? now : e.getTime();
          }
          if (fromMs > toMs) {
            [fromMs, toMs] = [toMs - 86_400_000, toMs];
          }
          limit = 8000;
        } else {
          const hours =
            range.preset === '30d'
              ? 24 * 30
              : range.preset === '7d'
                ? 24 * 7
                : range.preset === '3d'
                  ? 24 * 3
                  : 24;
          toMs = now;
          fromMs = now - hours * 3_600_000;
          limit = range.preset === '30d' ? 8000 : range.preset === '7d' || range.preset === '3d' ? 5000 : 2500;
        }

        const fromIso = new Date(fromMs).toISOString();
        const toIso = new Date(toMs).toISOString();
        const params = new URLSearchParams({
          from: fromIso,
          to: toIso,
          limit: String(limit),
        });
        if (memberUserId) params.set('userId', memberUserId);

        const momentParams = new URLSearchParams({ from: fromIso, to: toIso });
        if (memberUserId) momentParams.set('userId', memberUserId);

        const [res, momentsRes] = await Promise.all([
          withMinDelay(
            fetch(`${serverUrl}/api/realtime/groups/${targetGroupId}/trails?${params.toString()}`, {
              headers: { Authorization: `Bearer ${accessToken}` },
            }),
            240,
          ),
          fetch(
            `${serverUrl}/api/realtime/groups/${targetGroupId}/location-videos?${momentParams.toString()}`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          ).catch(() => null),
        ]);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          trails?: LocationBroadcast[];
          matchedTrails?: MatchedUserTrail[];
          meta?: TrailsResponseMeta;
        };
        const momentsPayload = momentsRes?.ok
          ? ((await momentsRes.json().catch(() => ({}))) as { snippets?: LocationVideoSnippet[] })
          : { snippets: [] };
        if (trailFetchSeqRef.current !== reqSeq) return;
        const points = data.trails ?? [];
        setMemberTrailPoints(points);
        setMemberMatchedTrails(data.matchedTrails ?? []);
        setTrailsMeta(data.meta ?? null);
        setTrailsMoments(momentsPayload.snippets ?? []);
        if (points.length === 0) {
          setTrailMessage('No recorded trail pings in this time window.');
        } else if (options.fitOnLoad) {
          let minLon = Infinity;
          let minLat = Infinity;
          let maxLon = -Infinity;
          let maxLat = -Infinity;
          for (const p of points) {
            if (p.longitude < minLon) minLon = p.longitude;
            if (p.longitude > maxLon) maxLon = p.longitude;
            if (p.latitude < minLat) minLat = p.latitude;
            if (p.latitude > maxLat) maxLat = p.latitude;
          }
          if (Number.isFinite(minLon)) {
            programmaticCameraMoveUntilRef.current = Date.now() + 800;
            if (Math.abs(maxLon - minLon) < 0.001 && Math.abs(maxLat - minLat) < 0.001) {
              cameraRef.current?.flyTo({
                center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2],
                zoom: 14,
                duration: 550,
              });
            } else {
              cameraRef.current?.fitBounds([minLon, minLat, maxLon, maxLat], {
                padding: { top: 80, right: 40, bottom: 260, left: 40 },
                duration: 550,
              });
            }
          }
        }
      } catch (err) {
        if (trailFetchSeqRef.current !== reqSeq) return;
        setMemberTrailPoints([]);
        setMemberMatchedTrails([]);
        setTrailsMeta(null);
        setTrailMessage(formatUserError(err, 'Unable to load trail right now.'));
      } finally {
        if (trailFetchSeqRef.current === reqSeq) {
          setTrailBusy(false);
        }
      }
    },
    [activeGroup, serverUrl, accessToken],
  );

  async function handleToggleMemberTrail(member: LocationBroadcast) {
    if (!activeGroup || !serverUrl || !accessToken) return;
    setActiveTrailUserId(member.userId);
    setFocusedTrip(null);
    setDrawerMode('trails');
    setMapViewMode('trails');
    lastNonChatModeRef.current = 'trails';
    setInspectorOpen(false);
    setTrailsPanelOpen(true);
    await fetchGroupTrails(trailTimeRange, member.userId, { fitOnLoad: true });
  }

  function handleSelectMember(loc: LocationBroadcast) {
    setSelectedMemberId(loc.userId);
    setDrawerMode('people');
    setGroupPopoverOpen(false);
    setMenuOpen(false);
    setMobileControlsOpen(false);
    setOpenClusterId(null);
    setInspectorTab('people');
    setInspectorOpen(true);
    if (activeTrailUserId && activeTrailUserId !== loc.userId) {
      setActiveTrailUserId(null);
      setMemberTrailPoints([]);
      setMemberMatchedTrails([]);
      setTrailMessage(null);
      setSelectedTrailPoint(null);
    }
    cameraRef.current?.flyTo({
      center: [loc.longitude, loc.latitude],
      zoom: Math.max(cameraViewRef.current.zoom, 14.5),
      duration: 600,
    });
  }

  async function handleCreatePlace() {
    if (!placeName.trim()) {
      setPlaceError('Enter a name for this place.');
      return;
    }
    if (!placeDraftCoord) {
      setPlaceError('Tap "Pick on Map" or "Use My GPS" to set place coordinates.');
      return;
    }
    const isPrivate = placeScopeGroupId === 'private' || !placeScopeGroupId;
    const targetGroupId = isPrivate ? null : placeScopeGroupId;

    setPlaceBusy(true);
    setPlaceError(null);
    setPlaceSuccess(null);
    try {
      const created = await withMinDelay(async () => {
        const res = await authedFetch('/api/realtime/places', {
          method: 'POST',
          body: JSON.stringify({
            name: placeName.trim(),
            latitude: placeDraftCoord.latitude,
            longitude: placeDraftCoord.longitude,
            radiusMeters: placeRadius,
            isPrivate,
            groupId: targetGroupId,
          }),
        });
        const body = (await res.json()) as { place?: GroupPlace; error?: string };
        if (!res.ok || !body.place) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return body.place;
      }, 400);

      setPlaceName('');
      setPlaceDraftCoord(null);
      setPlaceFormOpen(false);
      setPickingPlaceCoords(false);
      if (created.isPrivate || created.groupId === activeGroup?.id) {
        setPlaces((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
        setSelectedPlaceId(created.id);
      }
      setPlaceSuccess(
        `Saved "${created.name}" (${created.isPrivate ? 'Private' : 'Shared with group'})`,
      );
      cameraRef.current?.flyTo({
        center: [created.longitude, created.latitude],
        zoom: 14.8,
        duration: 600,
      });
    } catch (err) {
      setPlaceError(formatUserError(err, 'Failed to save place'));
    } finally {
      setPlaceBusy(false);
    }
  }

  async function handleDeletePlace(placeId: string) {
    setDeletingPlaceId(placeId);
    setPlaceError(null);
    setPlaceSuccess(null);
    try {
      await withMinDelay(async () => {
        const res = await authedFetch(`/api/realtime/places/${placeId}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
      }, 380);
      setPlaces((prev) => prev.filter((p) => p.id !== placeId));
      if (selectedPlaceId === placeId) setSelectedPlaceId(null);
      setPlaceSuccess('Place removed');
    } catch (err) {
      setPlaceError(formatUserError(err, 'Unable to delete place'));
    } finally {
      setDeletingPlaceId(null);
    }
  }

  async function handleUseGpsForPlace() {
    setPlaceError(null);
    if (selfCoord) {
      setPlaceDraftCoord({ latitude: selfCoord[1], longitude: selfCoord[0] });
      return;
    }
    try {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (fg.status !== 'granted') {
        setPlaceError('Grant location permission or use "Pick on Map".');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setSelfCoord([pos.coords.longitude, pos.coords.latitude]);
      setPlaceDraftCoord({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
      cameraRef.current?.flyTo({
        center: [pos.coords.longitude, pos.coords.latitude],
        zoom: 15,
        duration: 550,
      });
    } catch (err) {
      setPlaceError(formatUserError(err, 'Unable to read GPS coordinates'));
    }
  }

  const targetCacheRegion = useMemo(() => {
    const targetLat = selfCoord?.[1] ?? locations[0]?.latitude;
    const targetLon = selfCoord?.[0] ?? locations[0]?.longitude;
    if (targetLat !== undefined && targetLon !== undefined) {
      const match = findCoveringRegions(targetLat, targetLon, mapRegions)[0];
      if (match) return match;
    }
    return mapRegions.find((r) => !r.isStub) ?? mapRegions[0] ?? null;
  }, [selfCoord, locations, mapRegions]);

  async function openOfflineCacheModal() {
    setOfflineMessage(null);
    setOfflineModalOpen(true);
    const info = await getCachedRegionPmtilesInfo().catch(() => null);
    if (info) {
      setCacheInfo(info);
      setLocalPmtilesUri(info.exists ? info.uri : null);
    }
    if (!serverUrl) return;
    setEstimatingSize(true);
    try {
      const estimated = await estimateOfflineRegionSize(
        serverUrl,
        targetCacheRegion?.url ?? '/tiles/region.pmtiles',
        targetCacheRegion?.sizeBytes ?? null,
      );
      setEstimatedRegionBytes(estimated);
    } finally {
      setEstimatingSize(false);
    }
  }

  useEffect(() => {
    let active = true;
    void getOfflineMapAutoUpdatePreference()
      .then((enabled) => {
        if (active) setOfflineAutoUpdateDaily(enabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleToggleOfflineAutoUpdate() {
    const next = !offlineAutoUpdateDaily;
    setOfflineAutoUpdateDaily(next);
    await saveOfflineMapAutoUpdatePreference(next).catch(() => {});
  }

  async function handleCacheOfflineMap(silent = false) {
    if (cachingOffline || !serverUrl) return;
    const controller = new AbortController();
    offlineAbortRef.current = controller;
    setCachingOffline(true);
    if (!silent) {
      setOfflineMessage(null);
    }
    setDownloadProgress({
      bytesWritten: 0,
      totalBytes: estimatedRegionBytes ?? targetCacheRegion?.sizeBytes ?? 0,
      percent: 0,
    });
    try {
      const result = await withMinDelay(
        downloadOfflineRegionPmtilesWithProgress({
          serverUrl,
          regionUrl: targetCacheRegion?.url ?? '/tiles/region.pmtiles',
          expectedBytes: estimatedRegionBytes ?? targetCacheRegion?.sizeBytes ?? null,
          signal: controller.signal,
          onProgress: (progress) => setDownloadProgress(progress),
        }),
      );
      setLocalPmtilesUri(result.uri);
      const refreshed = await getCachedRegionPmtilesInfo().catch(() => null);
      setCacheInfo(
        refreshed ?? {
          exists: true,
          uri: result.uri,
          sizeBytes: result.sizeBytes,
          lastModified: Date.now(),
        },
      );
      if (!silent) {
        setOfflineMessage(
          `Cached ${targetCacheRegion?.displayName ?? targetCacheRegion?.name ?? 'regional'} map (${formatCacheBytes(result.sizeBytes)})`,
        );
      }
    } catch (err) {
      if (!silent) {
        const msg = err instanceof Error ? err.message : '';
        if (/cancelled/i.test(msg)) {
          setOfflineMessage('Offline map download cancelled.');
        } else {
          setOfflineMessage(formatUserError(err, 'Unable to download offline map right now.'));
        }
      }
    } finally {
      offlineAbortRef.current = null;
      setCachingOffline(false);
      setDownloadProgress(null);
    }
  }

  useEffect(() => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const maybeAutoUpdate = () => {
      if (
        !offlineAutoUpdateDaily ||
        !cacheInfo?.exists ||
        !serverUrl ||
        cachingOffline ||
        offlineAutoUpdateAttemptedRef.current
      ) {
        return;
      }
      const lastUpdatedMs = cacheInfo.lastModified ?? 0;
      if (Date.now() - lastUpdatedMs >= DAY_MS) {
        offlineAutoUpdateAttemptedRef.current = true;
        void handleCacheOfflineMap(true);
      }
    };
    maybeAutoUpdate();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        offlineAutoUpdateAttemptedRef.current = false;
        maybeAutoUpdate();
      }
    });
    return () => sub.remove();
  }, [offlineAutoUpdateDaily, cacheInfo?.exists, cacheInfo?.lastModified, serverUrl, cachingOffline]);

  function handleCancelOfflineDownload() {
    offlineAbortRef.current?.abort();
  }

  async function handleDeleteCachedMap() {
    try {
      await deleteCachedRegionPmtiles();
      setLocalPmtilesUri(null);
      setCacheInfo({ exists: false, uri: null, sizeBytes: 0, lastModified: null });
      setOfflineMessage('Removed cached offline map.');
    } catch (err) {
      setOfflineMessage(formatUserError(err, 'Unable to remove cached offline map.'));
    }
  }

  const uncoveredMobileTarget = useMemo(() => {
    if (!mapRegionsLoaded) return null;
    if (selfCoord && !isPointCoveredByRegions(selfCoord[1], selfCoord[0], mapRegions)) {
      return {
        latitude: selfCoord[1],
        longitude: selfCoord[0],
        key: `${selfCoord[1].toFixed(1)},${selfCoord[0].toFixed(1)}`,
      };
    }
    const firstMember = locations[0];
    if (firstMember && !isPointCoveredByRegions(firstMember.latitude, firstMember.longitude, mapRegions)) {
      return {
        latitude: firstMember.latitude,
        longitude: firstMember.longitude,
        key: `${firstMember.latitude.toFixed(1)},${firstMember.longitude.toFixed(1)}`,
      };
    }
    return null;
  }, [mapRegionsLoaded, mapRegions, selfCoord, locations]);

  async function handleRequestServerCityMap(latitude: number, longitude: number) {
    if (!serverUrl || !accessToken) return;
    try {
      const res = await fetch(`${serverUrl}/api/maps/download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ latitude, longitude }),
      });
      const data = (await res.json()) as {
        alreadyCovered?: boolean;
        pendingApproval?: boolean;
        request?: { status?: 'PENDING' | 'APPROVED' | 'DENIED' };
        job?: MapDownloadJob;
        regions?: MapRegion[];
        error?: string;
      };
      if (!res.ok) {
        setHubStatusMsg(data.error ?? 'Failed to request city map');
        return;
      }
      if (data.pendingApproval) {
        setMyTileRequestStatus({ hasRequested: true, status: 'PENDING' });
        setHubStatusMsg('Tile download request sent for Host Admin approval');
        return;
      }
      if (data.alreadyCovered && data.regions) {
        setMapRegions(data.regions);
        return;
      }
      if (data.job) {
        setActiveMapJob(data.job);
      }
    } catch (err) {
      setHubStatusMsg(formatUserError(err, 'Failed to request city map'));
    }
  }

  async function handleCheckOta() {
    if (updateCheckState === 'checking') return;
    setUpdateCheckState('checking');
    setHubStatusMsg(null);
    const startedAt = Date.now();
    const waitMinSpin = async () => {
      const remaining = 700 - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
      }
    };
    try {
      const res = await checkForOtaUpdate();
      const serverInfo = await checkServerAppVersion(false);
      await waitMinSpin();
      if (serverInfo?.updateAvailable) {
        setUpdateCheckState('behind');
        setHubStatusMsg(`v${INSTALLED_APP_VERSION} → v${serverInfo.latestMobileVersion}`);
      } else if (res.updated) {
        setUpdateCheckState('idle');
        setHubStatusMsg(res.message);
      } else {
        setUpdateCheckState('latest');
        setHubStatusMsg('You are in the latest version');
      }
    } catch {
      const serverInfo = await checkServerAppVersion(false);
      await waitMinSpin();
      if (serverInfo?.updateAvailable) {
        setUpdateCheckState('behind');
        setHubStatusMsg(`v${INSTALLED_APP_VERSION} → v${serverInfo.latestMobileVersion}`);
      } else if (serverInfo) {
        setUpdateCheckState('latest');
        setHubStatusMsg('You are in the latest version');
      } else {
        setUpdateCheckState('error');
        setHubStatusMsg('Unable to check app updates right now.');
      }
    }
  }

  async function uploadMobileChatAttachment(file: {
    uri: string;
    name: string;
    mimeType: string;
    width?: number;
    height?: number;
    durationMs?: number;
  }) {
    if (!activeGroup || !serverUrl || !accessToken) return;
    if (pendingAttachments.length >= 6) {
      setChatAttachmentError('Up to 6 attachments per message.');
      return;
    }
    setUploadingAttachment(true);
    setChatAttachmentError(null);
    try {
      const parameters: Record<string, string> = {};
      if (typeof file.width === 'number' && file.width > 0) {
        parameters.width = String(Math.round(file.width));
      }
      if (typeof file.height === 'number' && file.height > 0) {
        parameters.height = String(Math.round(file.height));
      }
      if (typeof file.durationMs === 'number' && file.durationMs >= 0) {
        parameters.durationMs = String(Math.round(file.durationMs));
      }
      const res = await uploadMultipartFile<{
        attachment?: MessageAttachment;
        error?: string;
      }>({
        url: `${serverUrl}/api/realtime/groups/${activeGroup.id}/attachments`,
        accessToken,
        fileUri: file.uri,
        fieldName: 'file',
        mimeType: file.mimeType,
        parameters,
      });
      const data = res.body ?? {};
      if (!res.ok || !data.attachment) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status})`);
      }
      setPendingAttachments((prev) => [...prev, data.attachment!].slice(0, 6));
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Failed to upload attachment');
    } finally {
      setUploadingAttachment(false);
    }
  }

  async function handlePickChatPhoto(fromCamera: boolean) {
    setChatAttachmentError(null);
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setChatAttachmentError(fromCamera ? 'Camera permission denied.' : 'Photo library permission denied.');
        return;
      }
      const picked = fromCamera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0]!;
      // Re-encode through ImageManipulator to strip EXIF/GPS before upload (#27 privacy)
      const cleaned = await ImageManipulator.manipulateAsync(asset.uri, [], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      await uploadMobileChatAttachment({
        uri: cleaned.uri,
        name: asset.fileName?.replace(/\.[^.]+$/, '.jpg') || `photo-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        width: cleaned.width,
        height: cleaned.height,
      });
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Unable to attach photo');
    }
  }

  async function handlePickChatDocument() {
    setChatAttachmentError(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.length) return;
      const doc = res.assets[0]!;
      await uploadMobileChatAttachment({
        uri: doc.uri,
        name: doc.name || `file-${Date.now()}`,
        mimeType: doc.mimeType || 'application/octet-stream',
      });
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Unable to pick file');
    }
  }

  async function handleToggleVoiceRecord() {
    setChatAttachmentError(null);
    try {
      if (audioRecorderState.isRecording) {
        voiceRecordingCancelRef.current = false;
        const durationMs = Math.max(500, Math.round(audioRecorderState.durationMillis || 1000));
        await audioRecorder.stop();
        const uri = audioRecorder.uri;
        if (!voiceRecordingCancelRef.current && uri) {
          await uploadMobileChatAttachment({
            uri,
            name: `voice-memo-${Date.now()}.m4a`,
            mimeType: 'audio/mp4',
            durationMs,
          });
        }
        return;
      }

      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setChatAttachmentError('Microphone permission is required to record voice memos.');
        return;
      }
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Voice recording failed');
    }
  }

  async function handleCancelVoiceRecord() {
    voiceRecordingCancelRef.current = true;
    try {
      if (audioRecorderState.isRecording) {
        await audioRecorder.stop();
      }
    } catch {
      // Ignore cancel stop errors
    }
  }

  async function handleSendChat() {
    if (!activeGroup || !serverUrl || !accessToken) return;
    const trimmed = chatText.trim();
    const sentAttachments = pendingAttachments;
    const attachmentIds = sentAttachments.map((a) => a.id);
    if (!trimmed && attachmentIds.length === 0) return;
    setChatAttachmentError(null);

    const clientTempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: ClientChatMessage = {
      id: clientTempId,
      clientTempId,
      groupId: activeGroup.id,
      senderId: userProfile?.id ?? '',
      senderUsername: userProfile?.username ?? 'You',
      senderAvatarUrl: userProfile?.avatarUrl ?? null,
      content: trimmed,
      ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
      kind: 'text',
      createdAt: new Date().toISOString(),
      deliveryState: 'sending',
    };
    setMessages((prev) => [...prev, optimistic]);
    setChatText('');
    setPendingAttachments([]);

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
      const res = await fetch(`${serverUrl}/api/realtime/groups/${activeGroup.id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: trimmed,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: ChatMessage;
        error?: string;
      };
      if (!res.ok || !data.message) {
        throw new Error(data.error || `Send failed (HTTP ${res.status})`);
      }
      const persisted = data.message;
      setMessages((prev) => {
        if (prev.some((m) => m.id === persisted.id)) {
          return prev.filter((m) => m.id !== clientTempId);
        }
        return prev.map((m) =>
          m.id === clientTempId ? { ...persisted, deliveryState: 'sent' } : m,
        );
      });
    } catch (err) {
      setChatAttachmentError(err instanceof Error ? err.message : 'Failed to send message');
      setMessages((prev) =>
        prev.map((m) => (m.id === clientTempId ? { ...m, deliveryState: 'failed' } : m)),
      );
    }
  }

  function openJoinQrModal(asPrompt = false) {
    setJoinIsPrompt(asPrompt);
    setQrScanning(false);
    setQrPasteInput('');
    setQrPreview(null);
    setQrError(null);
    setJoinQrOpen(true);
  }

  function closeJoinQrModal() {
    if (joinIsPrompt) {
      setInvitePromptDismissed(true);
    }
    setQrScanning(false);
    setJoinQrOpen(false);
    setJoinIsPrompt(false);
  }

  async function resolveMobileInvite(raw: string) {
    setQrError(null);
    setQrLoading(true);
    try {
      const parsed = parseInviteInput(raw);
      const targetServer = (parsed.serverUrl ?? serverUrl).replace(/\/$/, '');
      const data = await withMinDelay(async () => {
        const res = await fetch(
          `${targetServer}/api/auth/invites/${encodeURIComponent(parsed.inviteToken)}`,
        );
        const body = (await res.json()) as {
          error?: string;
          token?: string;
          groupId?: string;
          groupName?: string;
          assignedRole?: GroupRole;
          valid?: boolean;
        };
        if (!res.ok || !body.token || !body.groupName) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return body;
      });
      setQrPreview({
        token: data.token!,
        groupId: data.groupId ?? '',
        groupName: data.groupName!,
        assignedRole: data.assignedRole ?? 'MEMBER',
        valid: Boolean(data.valid),
      });
    } catch (err) {
      setQrPreview(null);
      setQrError(
        formatUserError(err, 'Invalid invite code or QR format. Please scan a valid LovedOnes invite.'),
      );
    } finally {
      setQrLoading(false);
    }
  }

  async function handleMobileQrScanned(result: BarcodeScanningResult) {
    if (!qrScanning) return;
    setQrScanning(false);
    await resolveMobileInvite(result.data);
  }

  async function handleConfirmJoinInvite() {
    if (!qrPreview || !qrPreview.valid) return;
    setQrLoading(true);
    setQrError(null);
    try {
      const data = await withMinDelay(async () => {
        const res = await authedFetch('/api/auth/join', {
          method: 'POST',
          body: JSON.stringify({ inviteToken: qrPreview.token }),
        });
        const body = (await res.json()) as { error?: string; groupId?: string; groupName?: string };
        if (!res.ok || !body.groupId) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return { groupId: body.groupId, groupName: body.groupName };
      });
      setInvitePromptDismissed(true);
      await fetchGroups();
      setActiveGroupId(data.groupId);
      await saveStoredConfig({ activeGroupId: data.groupId });
      socketRef.current?.emit('group:join', data.groupId);
      setJoinQrOpen(false);
      setJoinIsPrompt(false);
    } catch (err) {
      setQrError(formatUserError(err, 'Failed to join group'));
    } finally {
      setQrLoading(false);
    }
  }

  function openAccountModal() {
    setEditUsername(userProfile?.username ?? '');
    setEditEmail(userProfile?.email ?? '');
    setEditAvatarUrl(userProfile?.avatarUrl ?? '');
    setEditHaloColor(userProfile?.haloColor ?? null);
    setEditFuzzCircleColor(userProfile?.fuzzCircleColor ?? null);
    setAccountError(null);
    setAccountMessage(null);
    setPasswordError(null);
    setPasswordMessage(null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryEmailInput(userProfile?.recoveryEmail ?? '');
    setRecoveryCodeInput('');
    setRecoveryCodeSentTo(null);
    setRecoveryError(null);
    setRecoveryMessage(null);
    setAccountOpen(true);
  }

  async function handlePickSquareAvatar() {
    setAccountError(null);
    const result = await pickAndCropSquareAvatar();
    if (result.status === 'ok') {
      setEditAvatarUrl(result.dataUri);
    } else if (result.status === 'denied' || result.status === 'error') {
      setAccountError(result.message);
    }
  }

  async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const send = (token: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(`${serverUrl}${path}`, { ...init, headers });
    };

    let res = await send(accessToken);
    if (res.status === 401) {
      const cloned = (await res.clone().json().catch(() => null)) as {
        code?: string;
        error?: string;
      } | null;
      if (cloned?.code === 'ACCOUNT_REMOVED') {
        await stopBackgroundTracking().catch(() => {});
        await clearSessionConfig();
        const reason =
          cloned.error ?? 'Your account was removed from the server by an administrator.';
        Vibration.vibrate(180);
        void sendLocalNotification('Account Removed', reason);
        onSignedOut(reason);
        return res;
      }
    }
    if (res.status === 401 && refreshToken) {
      const refreshRes = await fetch(`${serverUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (refreshRes.ok) {
        const tokens = (await refreshRes.json()) as {
          accessToken?: string;
          refreshToken?: string;
        };
        if (tokens.accessToken && tokens.refreshToken) {
          setAccessToken(tokens.accessToken);
          setRefreshToken(tokens.refreshToken);
          await saveStoredConfig({
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
          });
          res = await send(tokens.accessToken);
        }
      } else if (refreshRes.status === 400 || refreshRes.status === 401) {
        const refreshErr = (await refreshRes.clone().json().catch(() => null)) as {
          code?: string;
          error?: string;
        } | null;
        await stopBackgroundTracking().catch(() => {});
        await clearSessionConfig();
        if (refreshErr?.code === 'ACCOUNT_REMOVED') {
          const reason =
            refreshErr.error ?? 'Your account was removed from the server by an administrator.';
          Vibration.vibrate(180);
          void sendLocalNotification('Account Removed', reason);
          onSignedOut(reason);
        } else {
          onSignedOut();
        }
      }
    }
    return res;
  }

  const profileSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const profileSaveSeqRef = useRef(0);

  const handleSaveProfile = useCallback(
    async (overrides?: {
      username?: string;
      email?: string;
      avatarUrl?: string;
      haloColor?: string | null;
      fuzzCircleColor?: string | null;
    }) => {
      if (!serverUrl || !accessToken) return;
      const nextUsername = (overrides?.username ?? editUsername).trim();
      const nextEmail = (overrides?.email ?? editEmail).trim();
      const trimmedAvatar = (overrides?.avatarUrl ?? editAvatarUrl).trim();
      const nextHalo = overrides?.haloColor !== undefined ? overrides.haloColor : editHaloColor;
      const nextFuzz =
        overrides?.fuzzCircleColor !== undefined ? overrides.fuzzCircleColor : editFuzzCircleColor;
      if (nextUsername.length < 2 || !nextEmail.includes('@')) return;
      if (trimmedAvatar && !isSafeAvatarUrl(trimmedAvatar)) {
        setAccountError('Avatar must be a valid http(s) URL or raster image data URI.');
        return;
      }
      const seq = ++profileSaveSeqRef.current;
      setAccountError(null);
      setAccountMessage(null);
      setAccountBusy(true);
      try {
        const res = await authedFetchRef.current('/api/auth/me', {
          method: 'PATCH',
          body: JSON.stringify({
            username: nextUsername,
            email: nextEmail,
            avatarUrl: trimmedAvatar || null,
            haloColor: nextHalo,
            fuzzCircleColor: nextFuzz,
          }),
        });
        const body = (await res.json()) as {
          error?: string;
          accessToken?: string;
          refreshToken?: string;
          user?: MobileStoredConfig['user'];
        };
        if (seq !== profileSaveSeqRef.current) return;
        if (!res.ok || !body.user) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        setUserProfile(body.user);
        if (body.accessToken) setAccessToken(body.accessToken);
        if (body.refreshToken) setRefreshToken(body.refreshToken);
        await saveStoredConfig({
          accessToken: body.accessToken ?? accessToken,
          refreshToken: body.refreshToken ?? refreshToken,
          user: body.user,
        });
        setLocations((prev) =>
          prev.map((loc) =>
            loc.userId === body.user!.id
              ? {
                  ...loc,
                  username: body.user!.username,
                  avatarUrl: body.user!.avatarUrl ?? null,
                  haloColor: body.user!.haloColor ?? null,
                  fuzzCircleColor: body.user!.fuzzCircleColor ?? null,
                }
              : loc,
          ),
        );
        setAccountMessage(null);
      } catch (err) {
        if (seq !== profileSaveSeqRef.current) return;
        setAccountError(formatUserError(err, 'Unable to save profile'));
      } finally {
        if (seq === profileSaveSeqRef.current) {
          setAccountBusy(false);
        }
      }
    },
    [
      serverUrl,
      accessToken,
      refreshToken,
      editUsername,
      editEmail,
      editAvatarUrl,
      editHaloColor,
      editFuzzCircleColor,
    ],
  );

  useEffect(() => {
    if (!accountOpen || !userProfile) return;
    const cleanName = editUsername.trim();
    const cleanEmail = editEmail.trim();
    const cleanAvatar = editAvatarUrl.trim();
    const unchanged =
      cleanName === userProfile.username &&
      cleanEmail === userProfile.email &&
      (cleanAvatar || null) === (userProfile.avatarUrl ?? null) &&
      (editHaloColor ?? null) === (userProfile.haloColor ?? null) &&
      (editFuzzCircleColor ?? null) === (userProfile.fuzzCircleColor ?? null);
    if (unchanged) return;
    if (cleanName.length < 2 || !cleanEmail.includes('@')) return;
    if (cleanAvatar && !isSafeAvatarUrl(cleanAvatar)) {
      setAccountError('Avatar must be a valid http(s) URL or raster image data URI.');
      return;
    }
    if (profileSaveTimerRef.current) {
      clearTimeout(profileSaveTimerRef.current);
    }
    profileSaveTimerRef.current = setTimeout(() => {
      profileSaveTimerRef.current = null;
      void handleSaveProfile();
    }, 650);
    return () => {
      if (profileSaveTimerRef.current) {
        clearTimeout(profileSaveTimerRef.current);
        profileSaveTimerRef.current = null;
      }
    };
  }, [
    accountOpen,
    userProfile,
    editUsername,
    editEmail,
    editAvatarUrl,
    editHaloColor,
    editFuzzCircleColor,
    handleSaveProfile,
  ]);

  async function handleSendRecoveryCode() {
    if (!serverUrl || !accessToken) return;
    const target = recoveryEmailInput.trim();
    if (!target) {
      setRecoveryError('Enter an email address to verify.');
      return;
    }
    setRecoveryError(null);
    setRecoveryMessage(null);
    setRecoveryAction('send');
    try {
      const data = await withMinDelay(async () => {
        const res = await authedFetch('/api/auth/recovery-email/send-code', {
          method: 'POST',
          body: JSON.stringify({ recoveryEmail: target }),
        });
        const body = (await res.json()) as {
          error?: string;
          recoveryEmail?: string;
          user?: MobileStoredConfig['user'];
        };
        if (!res.ok || !body.user) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return body;
      });
      setUserProfile(data.user!);
      await saveStoredConfig({ user: data.user! });
      const sentEmail = data.recoveryEmail ?? target;
      setRecoveryEmailInput(sentEmail);
      setRecoveryCodeSentTo(sentEmail);
      setRecoveryMessage(`6-digit code sent to ${sentEmail}`);
    } catch (err) {
      setRecoveryError(formatUserError(err, 'Failed to send code'));
    } finally {
      setRecoveryAction(null);
    }
  }

  async function handleVerifyRecoveryEmail() {
    if (!serverUrl || !accessToken) return;
    const target = (recoveryCodeSentTo ?? recoveryEmailInput).trim();
    if (!target || !recoveryCodeInput.trim()) return;
    setRecoveryError(null);
    setRecoveryMessage(null);
    setRecoveryAction('verify');
    try {
      const data = await withMinDelay(async () => {
        const res = await authedFetch('/api/auth/recovery-email/verify', {
          method: 'POST',
          body: JSON.stringify({
            recoveryEmail: target,
            code: recoveryCodeInput.trim(),
          }),
        });
        const body = (await res.json()) as {
          error?: string;
          user?: MobileStoredConfig['user'];
        };
        if (!res.ok || !body.user) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return body;
      });
      setUserProfile(data.user!);
      await saveStoredConfig({ user: data.user! });
      setRecoveryCodeInput('');
      setRecoveryCodeSentTo(null);
      setRecoveryMessage('Backup email verified!');
    } catch (err) {
      setRecoveryError(formatUserError(err, 'Failed to verify code'));
    } finally {
      setRecoveryAction(null);
    }
  }

  async function handleClearRecoveryEmail() {
    if (!serverUrl || !accessToken) return;
    setRecoveryError(null);
    setRecoveryMessage(null);
    setRecoveryAction('clear');
    try {
      const data = await withMinDelay(async () => {
        const res = await authedFetch('/api/auth/recovery-email', {
          method: 'DELETE',
        });
        const body = (await res.json()) as {
          error?: string;
          user?: MobileStoredConfig['user'];
        };
        if (!res.ok || !body.user) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        return body;
      });
      setUserProfile(data.user!);
      await saveStoredConfig({ user: data.user! });
      setRecoveryEmailInput('');
      setRecoveryCodeInput('');
      setRecoveryCodeSentTo(null);
      setRecoveryMessage('Backup email removed');
    } catch (err) {
      setRecoveryError(formatUserError(err, 'Unable to remove backup email'));
    } finally {
      setRecoveryAction(null);
    }
  }

  async function handleChangePassword() {
    if (!serverUrl || !accessToken) return;
    setPasswordError(null);
    setPasswordMessage(null);
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      await withMinDelay(async () => {
        const res = await authedFetch('/api/auth/password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        const body = (await res.json()) as { error?: string; updated?: boolean };
        if (!res.ok) {
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('Password updated');
    } catch (err) {
      setPasswordError(formatUserError(err, 'Unable to change password'));
    } finally {
      setPasswordBusy(false);
    }
  }

  const centerCoord: [number, number] = selfCoord
    ? selfCoord
    : locations[0]
      ? [locations[0].longitude, locations[0].latitude]
      : [13.4448, 52.5069];

  const myUserId = userProfile?.id ?? config.user?.id;
  const showSelfMarker = Boolean(
    selfCoord && !locations.some((loc) => loc.userId === myUserId && !loc.isFuzzed),
  );
  const selfAvatarUrl = isSafeAvatarUrl(userProfile?.avatarUrl) ? userProfile!.avatarUrl : null;
  const selfHaloColor = isSafeHexColor(userProfile?.haloColor)
    ? userProfile!.haloColor!
    : DEFAULT_EXACT_HALO_COLOR;

  const selectedMember = useMemo(
    () => (selectedMemberId ? locations.find((l) => l.userId === selectedMemberId) ?? null : null),
    [locations, selectedMemberId],
  );

  const fuzzedZonesGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: locations
        .filter((loc) => loc.isFuzzed)
        .map((loc) => {
          const rawFuzz =
            loc.fuzzCircleColor ??
            (loc.userId === myUserId ? userProfile?.fuzzCircleColor : null) ??
            null;
          const color = isSafeHexColor(rawFuzz) ? rawFuzz : DEFAULT_FUZZ_CIRCLE_COLOR;
          return {
            type: 'Feature' as const,
            geometry: {
              type: 'Polygon' as const,
              coordinates: [
                buildGeodesicCircleRing(loc.longitude, loc.latitude, FUZZED_AREA_RADIUS_METERS),
              ],
            },
            properties: { userId: loc.userId, color },
          };
        }),
    }),
    [locations, myUserId, userProfile?.fuzzCircleColor],
  );

  const placesGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: places.map((place) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Polygon' as const,
          coordinates: [
            buildGeodesicCircleRing(place.longitude, place.latitude, place.radiusMeters),
          ],
        },
        properties: {
          placeId: place.id,
          name: place.name,
          isPrivate: place.isPrivate ? 1 : 0,
          color: place.isPrivate ? '#4f46e5' : '#0d9488',
        },
      })),
    }),
    [places],
  );

  useEffect(() => {
    if (mapViewMode !== 'trails') {
      setActiveReplayTrip(null);
      setPickingTripStop(false);
    }
  }, [mapViewMode, activeGroupId]);

  const effectiveTrailPoints = useMemo(() => {
    if (activeReplayTrip?.pinnedTrailSnapshot && activeReplayTrip.pinnedTrailSnapshot.length > 0) {
      return tripSnapshotToLocationBroadcasts(activeReplayTrip);
    }
    return memberTrailPoints;
  }, [activeReplayTrip, memberTrailPoints]);

  const effectiveMatchedTrails = useMemo(() => {
    if (activeReplayTrip?.pinnedTrailSnapshot && activeReplayTrip.pinnedTrailSnapshot.length > 0) {
      return [];
    }
    return memberMatchedTrails;
  }, [activeReplayTrip, memberMatchedTrails]);

  const compactedTrail = useMemo(() => {
    if (!activeTrailUserId || effectiveTrailPoints.length === 0) return null;
    const filtered = effectiveTrailPoints.filter((t) => t.userId === activeTrailUserId);
    const compacted = averageNearbyTrailPings(filtered);
    return compacted[0] ?? null;
  }, [activeTrailUserId, effectiveTrailPoints]);

  const trailMemberOptions = useMemo(() => {
    const byId = new globalThis.Map<string, string>();
    for (const loc of locations) byId.set(loc.userId, loc.username);
    for (const pt of effectiveTrailPoints) {
      if (!byId.has(pt.userId)) byId.set(pt.userId, pt.username);
    }
    return Array.from(byId.entries())
      .map(([userId, username]) => ({ userId, username }))
      .sort((a, b) => a.username.localeCompare(b.username));
  }, [locations, effectiveTrailPoints]);

  const mobileTrailTrips = useMemo(() => {
    if (drawerMode !== 'trails') return [];
    const built = buildTrailTrips({
      trails: effectiveTrailPoints,
      matchedTrails: effectiveMatchedTrails,
      mode: trailDisplayMode,
      filterUserId: activeTrailUserId,
      places,
      includeStays: trailIncludeStays,
    });
    return sortTrailTrips(built, trailSortBy);
  }, [
    drawerMode,
    effectiveTrailPoints,
    effectiveMatchedTrails,
    trailDisplayMode,
    activeTrailUserId,
    places,
    trailIncludeStays,
    trailSortBy,
  ]);

  const mobileTimelapseTimeline = useMemo(
    () =>
      drawerMode !== 'trails'
        ? buildTimelapseTimeline({ trails: [] })
        : buildTimelapseTimeline({
            trails: effectiveTrailPoints,
            matchedTrails: effectiveMatchedTrails,
            mode: trailDisplayMode,
            filterUserId: activeTrailUserId,
            focusTrip: focusedTrip
              ? {
                  userId: focusedTrip.userId,
                  startedAt: focusedTrip.startedAt,
                  endedAt: focusedTrip.endedAt,
                }
              : null,
            compactIdle: timelapseCompactIdle,
          }),
    [
      drawerMode,
      effectiveTrailPoints,
      effectiveMatchedTrails,
      trailDisplayMode,
      activeTrailUserId,
      focusedTrip,
      timelapseCompactIdle,
    ],
  );

  const prevMobileTimelineSigRef = useRef('');
  useEffect(() => {
    const sig = `${mobileTimelapseTimeline.realStartMs}:${mobileTimelapseTimeline.realEndMs}:${mobileTimelapseTimeline.tracks.length}:${focusedTrip?.id ?? 'all'}`;
    if (sig !== prevMobileTimelineSigRef.current) {
      prevMobileTimelineSigRef.current = sig;
      setTimelapsePlaying(false);
      setTimelapseVirtualMs(mobileTimelapseTimeline.virtualDurationMs);
      if (!focusedTrip) {
        setTimelapseEngaged(false);
        setTimelapseFocusMode(false);
      }
    }
  }, [mobileTimelapseTimeline, focusedTrip]);

  const mobileCurrentRealMs = useMemo(
    () => virtualToRealMs(mobileTimelapseTimeline, timelapseVirtualMs),
    [mobileTimelapseTimeline, timelapseVirtualMs],
  );

  const mobileAlignedMoments = useMemo(
    () => alignMomentsToTimelapse(mobileTimelapseTimeline, trailsMoments, mobileCurrentRealMs),
    [mobileTimelapseTimeline, trailsMoments, mobileCurrentRealMs],
  );

  const activeMobileMoment = useMemo(() => {
    if (drawerMode !== 'trails' || (!timelapseEngaged && !timelapsePlaying && !timelapseFocusMode)) {
      return null;
    }
    return mobileAlignedMoments.find((m) => m.isActive)?.snippet ?? null;
  }, [drawerMode, mobileAlignedMoments, timelapseEngaged, timelapsePlaying, timelapseFocusMode]);

  useEffect(() => {
    if (!timelapsePlaying || !storyMode || Boolean(activeVideoModal) || drawerMode !== 'trails') {
      return;
    }
    const nextMoment = mobileAlignedMoments.find(
      (m) => m.isActive && !triggeredStoryIdsRef.current.has(m.snippet.id),
    );
    if (!nextMoment) return;
    triggeredStoryIdsRef.current.add(nextMoment.snippet.id);
    storyAutoPausedRef.current = true;
    setTimelapsePlaying(false);
    setActiveVideoModal({ snippet: nextMoment.snippet, fromStory: true });
  }, [mobileAlignedMoments, timelapsePlaying, storyMode, activeVideoModal, drawerMode]);

  useEffect(() => {
    const isOpen = Boolean(activeVideoModal);
    const wasOpen = prevStoryModalOpenRef.current;
    prevStoryModalOpenRef.current = isOpen;
    if (wasOpen && !isOpen && storyAutoPausedRef.current) {
      storyAutoPausedRef.current = false;
      if (storyMode && mobileVirtualRef.current < mobileTimelapseTimeline.virtualDurationMs - 50) {
        setTimelapsePlaying(true);
      }
    }
  }, [activeVideoModal, storyMode, mobileTimelapseTimeline.virtualDurationMs]);

  const mobileTimelapseFrame = useMemo(() => {
    if (
      drawerMode !== 'trails' ||
      mobileTimelapseTimeline.isEmpty ||
      (!timelapseEngaged && !timelapsePlaying && !timelapseFocusMode)
    ) {
      return null;
    }
    return sampleTimelapseFrame(mobileTimelapseTimeline, mobileCurrentRealMs, { places });
  }, [
    drawerMode,
    mobileTimelapseTimeline,
    mobileCurrentRealMs,
    timelapseEngaged,
    timelapsePlaying,
    timelapseFocusMode,
    places,
  ]);

  const mobileVirtualRef = useRef(timelapseVirtualMs);
  mobileVirtualRef.current = timelapseVirtualMs;
  const mobilePlayingRef = useRef(timelapsePlaying);
  mobilePlayingRef.current = timelapsePlaying;

  useEffect(() => {
    if (
      !timelapsePlaying ||
      drawerMode !== 'trails' ||
      mobileTimelapseTimeline.isEmpty ||
      mobileTimelapseTimeline.virtualDurationMs <= 0
    ) {
      return;
    }
    let rafId: number | null = null;
    let lastAt = performance.now();
    const tick = (now: number) => {
      if (!mobilePlayingRef.current) return;
      const dtMs = Math.min(100, Math.max(0, now - lastAt));
      lastAt = now;
      const nextV = mobileVirtualRef.current + dtMs * timelapseSpeed;
      if (nextV >= mobileTimelapseTimeline.virtualDurationMs) {
        if (timelapseLoop) {
          triggeredStoryIdsRef.current.clear();
          mobileVirtualRef.current = 0;
          setTimelapseVirtualMs(0);
        } else {
          mobileVirtualRef.current = mobileTimelapseTimeline.virtualDurationMs;
          setTimelapseVirtualMs(mobileTimelapseTimeline.virtualDurationMs);
          setTimelapsePlaying(false);
          return;
        }
      } else {
        mobileVirtualRef.current = nextV;
        setTimelapseVirtualMs(nextV);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [timelapsePlaying, timelapseSpeed, timelapseLoop, drawerMode, mobileTimelapseTimeline]);

  useEffect(() => {
    if (drawerMode !== 'trails' || !timelapseFollowUserId || !mobileTimelapseFrame) return;
    const target = mobileTimelapseFrame.markers.find((m) => m.userId === timelapseFollowUserId);
    if (!target) return;
    programmaticCameraMoveUntilRef.current = Date.now() + 260;
    cameraRef.current?.jumpTo({
      center: [target.longitude, target.latitude],
    });
  }, [drawerMode, timelapseFollowUserId, mobileTimelapseFrame]);

  const memberTrailGeoJson = useMemo(() => {
    const showTrailsOnMap = drawerMode === 'trails' || Boolean(activeTrailUserId);
    if (!showTrailsOnMap || effectiveTrailPoints.length === 0) {
      return {
        type: 'FeatureCollection' as const,
        features: [],
      };
    }
    if (mobileTimelapseFrame) {
      return {
        type: 'FeatureCollection' as const,
        features: mobileTimelapseFrame.features,
      };
    }
    if (focusedTrip && focusedTrip.segments.length > 0) {
      const { features } = buildTrailGeoJsonFeatures({
        trails: [],
        matchedTrails: [
          {
            userId: focusedTrip.userId,
            username: focusedTrip.username,
            stops: [],
            visits: focusedTrip.visits,
            segments: focusedTrip.segments,
            hasRoadMatches: focusedTrip.segments.some((s) => s.kind === 'road'),
          },
        ],
        mode: trailDisplayMode,
        places,
      });
      return {
        type: 'FeatureCollection' as const,
        features,
      };
    }
    const { features } = buildTrailGeoJsonFeatures({
      trails: effectiveTrailPoints,
      matchedTrails: effectiveMatchedTrails,
      mode: trailDisplayMode,
      filterUserId: activeTrailUserId,
      places,
    });
    return {
      type: 'FeatureCollection' as const,
      features,
    };
  }, [
    drawerMode,
    activeTrailUserId,
    effectiveTrailPoints,
    effectiveMatchedTrails,
    trailDisplayMode,
    places,
    mobileTimelapseFrame,
    focusedTrip,
  ]);

  const terminatorGeoJson = useMemo(() => {
    void terminatorTick;
    return buildSolarTerminatorGeoJson(new Date(), { polarCapLat: 85.0 });
  }, [terminatorTick]);

  // Keep chatOpen synchronized so read-cursor & unread badge logic works in full-focus Chat.
  useEffect(() => {
    const activeChatSurface = mapViewMode === 'chat';
    setChatOpen(activeChatSurface);
    if (activeChatSurface) {
      setUnreadChatCount(0);
      setChatBanner(null);
    }
  }, [mapViewMode]);

  // Fetch location check-in requests for the active group (for Inspector Alerts tab)
  const authedFetchRef = useRef(authedFetch);
  authedFetchRef.current = authedFetch;

  const fetchLocationRequests = useCallback(async () => {
    if (!activeGroup?.id || !serverUrl || !accessToken) {
      setLocationRequests([]);
      return;
    }
    setRequestsLoading(true);
    try {
      const res = await authedFetchRef.current(
        `/api/realtime/groups/${activeGroup.id}/location-requests`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { requests?: LocationRequestItem[] };
      if (Array.isArray(data.requests)) {
        setLocationRequests(data.requests);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setRequestsLoading(false);
    }
  }, [activeGroup?.id, serverUrl, accessToken]);

  useEffect(() => {
    void fetchLocationRequests();
  }, [fetchLocationRequests]);

  const handleRespondLocationRequest = useCallback(
    async (
      requestId: string,
      action: 'accept' | 'decline',
      durationMinutes?: number,
    ) => {
      if (!activeGroup?.id) return;
      setRequestActionBusyId(requestId);
      try {
        const res = await authedFetchRef.current(
          `/api/realtime/groups/${activeGroup.id}/location-requests/${requestId}/respond`,
          {
            method: 'POST',
            body: JSON.stringify({ action, durationMinutes }),
          },
        );
        if (res.ok) {
          await fetchLocationRequests();
        }
      } finally {
        setRequestActionBusyId(null);
      }
    },
    [activeGroup?.id, fetchLocationRequests],
  );

  const handleCreateLocationRequest = useCallback(
    async (targetUserId: string) => {
      if (!activeGroup?.id) return;
      setSendingRequestTargetId(targetUserId);
      try {
        const res = await authedFetchRef.current(
          `/api/realtime/groups/${activeGroup.id}/location-requests`,
          {
            method: 'POST',
            body: JSON.stringify({ targetUserId, suggestedDurationMinutes: 15 }),
          },
        );
        if (res.ok) {
          await fetchLocationRequests();
          setHubStatusMsg('Check-in request sent.');
        }
      } finally {
        setSendingRequestTargetId(null);
      }
    },
    [activeGroup?.id, fetchLocationRequests],
  );

  const handleCreateGroup = useCallback(
    async (name: string) => {
      const res = await authedFetchRef.current('/api/auth/groups', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setHubStatusMsg(formatUserError((body as { error?: string }).error ?? 'Failed to create group'));
        return;
      }
      const data = (await res.json()) as { group?: { id: string } };
      await fetchGroups();
      if (data.group?.id) {
        setActiveGroupId(data.group.id);
        void saveStoredConfig({ activeGroupId: data.group.id });
      }
      setGroupPopoverOpen(false);
    },
    [fetchGroups],
  );

  const closeAllFloatingOverlays = useCallback(() => {
    setGroupPopoverOpen(false);
    setMenuOpen(false);
    setMobileControlsOpen(false);
    setMobileControlsView('main');
    setInspectorOpen(false);
    setTrailsPanelOpen(false);
    setOpenClusterId(null);
  }, []);

  const handleSelectMapViewMode = useCallback(
    (nextMode: MobileMapViewMode) => {
      setGroupPopoverOpen(false);
      setMenuOpen(false);
      setMobileControlsOpen(false);
      setOpenClusterId(null);
      if (nextMode === 'chat') {
        setInspectorOpen(false);
        setTrailsPanelOpen(false);
        setMapViewMode('chat');
        return;
      }
      lastNonChatModeRef.current = nextMode;
      setMapViewMode(nextMode);
      if (nextMode === 'trails') {
        setDrawerMode('trails');
        setInspectorOpen(false);
        setTrailsPanelOpen(true);
        if (memberTrailPoints.length === 0) {
          void fetchGroupTrails(trailTimeRange, activeTrailUserId, { fitOnLoad: true });
        }
      } else if (nextMode === 'places') {
        setDrawerMode('places');
        setTrailsPanelOpen(false);
        setInspectorTab('places');
        setInspectorOpen(true);
      } else {
        setDrawerMode('people');
        setTrailsPanelOpen(false);
      }
    },
    [memberTrailPoints.length, fetchGroupTrails, trailTimeRange, activeTrailUserId],
  );

  const handleZoomStep = useCallback((delta: -1 | 1) => {
    const nextZoom = Math.max(1, Math.min(20, cameraViewRef.current.zoom + delta));
    cameraRef.current?.easeTo({
      center: cameraViewRef.current.center,
      zoom: nextZoom,
      bearing: cameraViewRef.current.bearing,
      duration: 240,
    });
  }, []);

  const handleResetNorth = useCallback(() => {
    setMapBearing(0);
    mapBearingRef.current = 0;
    cameraRef.current?.easeTo({
      center: cameraViewRef.current.center,
      zoom: cameraViewRef.current.zoom,
      bearing: 0,
      duration: 320,
    });
  }, []);

  const handleDismissBackBreadcrumb = useCallback(() => {
    setCameraHistory([]);
  }, []);

  const handleBackCamera = useCallback(() => {
    setCameraHistory((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      setOpenClusterId(null);
      programmaticCameraMoveUntilRef.current = Date.now() + 700;
      cameraRef.current?.flyTo({
        center: target.center,
        zoom: target.zoom,
        duration: 480,
      });
      return prev.slice(0, -1);
    });
  }, []);

  const pendingIncomingRequestCount = useMemo(
    () =>
      locationRequests.filter(
        (r) => r.targetUserId === myUserId && r.status === 'pending',
      ).length,
    [locationRequests, myUserId],
  );

  const mediaAttachmentCount = useMemo(
    () => messages.reduce((acc, m) => acc + (m.attachments?.length ?? 0), 0),
    [messages],
  );

  const visibleChatDisplayItems = useMemo(
    () =>
      chatFilter === 'media'
        ? chatDisplayItems.filter((item) => (item.message.attachments?.length ?? 0) > 0)
        : chatDisplayItems,
    [chatFilter, chatDisplayItems],
  );

  // Screen-space clustering for Live/Places modes (matching web PR #75)
  const clusteringActive = !(drawerMode === 'trails' && mobileTimelapseFrame);
  const { screenClusters, clusteredKeys, clusterItemMetaMap } = useMemo(() => {
    const metaMap = new globalThis.Map<string, MobileClusterItemMeta>();
    if (!clusteringActive) {
      return {
        screenClusters: [],
        clusteredKeys: new Set<string>(),
        clusterItemMetaMap: metaMap,
      };
    }

    const rawItems: Array<Omit<ClusterableMapItem, 'screen'>> = [];

    for (const loc of locations) {
      const rawHalo =
        loc.haloColor ?? (loc.userId === myUserId ? userProfile?.haloColor : null) ?? null;
      const accent = isSafeHexColor(rawHalo)
        ? rawHalo
        : loc.isFuzzed
          ? DEFAULT_FUZZED_HALO_COLOR
          : DEFAULT_EXACT_HALO_COLOR;
      const pinAvatar =
        loc.avatarUrl ?? (loc.userId === myUserId ? userProfile?.avatarUrl : null) ?? null;
      const key = `member:${loc.userId}`;
      metaMap.set(key, {
        accentColor: accent,
        avatarUrl: pinAvatar,
        isFuzzed: loc.isFuzzed,
        badge: formatLastSeenRelative(loc.recordedAt, presenceNowMs),
        subtitle: loc.isFuzzed ? 'FUZZED (~1 km)' : 'EXACT',
      });
      rawItems.push({
        key,
        kind: 'member',
        id: loc.userId,
        latitude: loc.latitude,
        longitude: loc.longitude,
        label: loc.username,
        previewColor: accent,
        previewAvatarUrl: pinAvatar,
      });
    }

    const activeVideos =
      drawerMode === 'trails'
        ? trailsMoments.filter((v) => !activeTrailUserId || v.userId === activeTrailUserId)
        : locationVideos;
    for (const snippet of activeVideos) {
      const isPhoto = snippet.mimeType.startsWith('image/');
      const durSec = Math.max(1, Math.round(snippet.durationMs / 1000));
      const key = `video:${snippet.id}`;
      metaMap.set(key, {
        isFuzzed: snippet.isFuzzed,
        badge: isPhoto ? 'Photo' : snippet.isFuzzed ? `~${durSec}s` : `${durSec}s`,
        subtitle: `by ${snippet.username}`,
      });
      rawItems.push({
        key,
        kind: 'video',
        id: snippet.id,
        latitude: snippet.latitude,
        longitude: snippet.longitude,
        label: snippet.caption?.trim() || `${snippet.username}'s moment`,
      });
    }

    for (const place of places) {
      const color = place.isPrivate
        ? customization.mapAccents.privatePlaceColor
        : customization.mapAccents.groupPlaceColor;
      const key = `place:${place.id}`;
      metaMap.set(key, {
        accentColor: color,
        badge: `${Math.round(place.radiusMeters)}m`,
        subtitle: place.isPrivate ? 'Private' : place.groupName ?? activeGroup?.name ?? 'Group',
      });
      rawItems.push({
        key,
        kind: 'place',
        id: place.id,
        latitude: place.latitude,
        longitude: place.longitude,
        label: place.name,
        previewColor: color,
      });
    }

    const clusters = buildMobileScreenClusters(rawItems, cameraSnapshot, {
      width: windowWidth,
      height: windowHeight,
    });
    const hiddenKeys = new Set<string>();
    for (const c of clusters) {
      if (c.isCluster) {
        for (const item of c.items) hiddenKeys.add(item.key);
      }
    }

    return {
      screenClusters: clusters,
      clusteredKeys: hiddenKeys,
      clusterItemMetaMap: metaMap,
    };
  }, [
    clusteringActive,
    locations,
    myUserId,
    userProfile?.haloColor,
    userProfile?.avatarUrl,
    presenceNowMs,
    drawerMode,
    trailsMoments,
    activeTrailUserId,
    locationVideos,
    places,
    customization.mapAccents.privatePlaceColor,
    customization.mapAccents.groupPlaceColor,
    activeGroup?.name,
    cameraSnapshot,
    windowWidth,
    windowHeight,
  ]);

  // Reconcile collapsed cluster pills through the 3-pass blob-merge animator
  useEffect(() => {
    const collapsed = clusteringActive
      ? screenClusters.filter((cluster) => cluster.isCluster)
      : [];
    clusterTransitionIdRef.current += 1;
    const tid = clusterTransitionIdRef.current;
    const nextSlots = reconcileAnimatedClusters(prevClusterSlotsRef.current, collapsed, {
      nextTransitionId: tid,
      reducedMotion: mobileTokens.reducedMotion,
    });
    prevClusterSlotsRef.current = nextSlots.filter((s) => !s.isGhost);
    setAnimatedClusterSlots(nextSlots);

    const hasGhosts = nextSlots.some((s) => s.isGhost);
    if (!hasGhosts) return;

    const cleanupTimer = setTimeout(() => {
      setAnimatedClusterSlots((curr) =>
        curr.filter((s) => !(s.isGhost && s.transitionId === tid)),
      );
    }, 240);
    return () => clearTimeout(cleanupTimer);
  }, [clusteringActive, screenClusters, mobileTokens.reducedMotion]);

  const openCluster = useMemo(
    () => screenClusters.find((c) => c.clusterId === openClusterId) ?? null,
    [screenClusters, openClusterId],
  );

  const clusterLabelMap = useMemo(() => {
    const map = new globalThis.Map<string, { label: string; heading: string }>();
    const zoom = cameraSnapshot.zoom;
    for (const cluster of screenClusters) {
      if (!cluster.isCluster) continue;
      const placeItems = cluster.items.filter((i) => i.kind === 'place');
      const hasPlaceInCluster = placeItems.length > 0;
      const singlePlaceLabel =
        placeItems.length === 1 ? placeItems[0]!.label : null;
      const onlyFuzzed =
        cluster.items.length > 0 &&
        cluster.items.every((item) => {
          if (item.kind === 'member') {
            const loc = locations.find((l) => l.userId === item.id);
            return Boolean(loc && loc.privacyMode === 'FUZZED');
          }
          if (item.kind === 'video') {
            const vid = locationVideos.find((v) => v.id === item.id);
            return Boolean(vid?.isFuzzed);
          }
          return false;
        });

      const countryPolygon = findCountryAtCoordinates(
        cluster.anchorLatitude,
        cluster.anchorLongitude,
      );
      let resolvedCountryName = countryPolygon;
      const candidates: ClusterGeoCandidate[] = [];
      const countryHintLower = countryPolygon?.trim().toLowerCase() ?? '';

      for (const feat of mapPlaceFeatures) {
        const display = labelLanguage === 'local' ? feat.localLabel : feat.label;
        if (
          feat.kind === 'country' &&
          countryHintLower &&
          labelLanguage === 'local' &&
          (feat.label.toLowerCase() === countryHintLower ||
            feat.localLabel.toLowerCase() === countryHintLower)
        ) {
          resolvedCountryName = feat.localLabel || feat.label;
        }
        if (feat.kind === 'country' && countryHintLower) continue;
        const distMeters = haversineMeters(
          cluster.anchorLatitude,
          cluster.anchorLongitude,
          feat.lat,
          feat.lon,
        );
        if (distMeters > CLUSTER_GEO_MAX_RADIUS_METERS[feat.kind]) continue;
        candidates.push({
          kind: feat.kind,
          label: display,
          distanceMeters: distMeters,
        });
      }

      const resolved = pickZoomAwareClusterLabel({
        zoom,
        fallbackLabel: cluster.summary.primaryLabel,
        hasPlaceInCluster,
        placeLabel: singlePlaceLabel,
        countryName: resolvedCountryName,
        candidates,
        onlyFuzzed,
      });
      map.set(cluster.clusterId, { label: resolved.label, heading: resolved.heading });
    }
    return map;
  }, [
    screenClusters,
    cameraSnapshot.zoom,
    mapPlaceFeatures,
    labelLanguage,
    locations,
    locationVideos,
  ]);

  const handlePressClusterPill = useCallback(
    (cluster: (typeof screenClusters)[number]) => {
      lastClusterPressAtRef.current = Date.now();
      setGroupPopoverOpen(false);
      setMenuOpen(false);
      setMobileControlsOpen(false);
      setInspectorOpen(false);

      const bounds = computeClusterSpreadBounds(cluster, cameraViewRef.current.zoom);
      if (bounds.hasSpread) {
        const backLabel =
          clusterLabelMap.get(cluster.clusterId)?.label ?? activeGroup?.name ?? 'Map';
        setCameraHistory((prev) => [
          ...prev.slice(-3),
          {
            label: backLabel,
            center: cameraViewRef.current.center,
            zoom: cameraViewRef.current.zoom,
          },
        ]);
        setOpenClusterId(null);
        programmaticCameraMoveUntilRef.current = Date.now() + 800;
        cameraRef.current?.fitBounds(
          [bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat],
          {
            padding: { top: 100, right: 56, bottom: 130, left: 56 },
            duration: 520,
          },
        );
        return;
      }

      setOpenClusterId((prev) => (prev === cluster.clusterId ? null : cluster.clusterId));
    },
    [activeGroup?.name, clusterLabelMap],
  );

  const handleSelectClusterItem = useCallback(
    (item: ClusterableMapItem) => {
      setOpenClusterId(null);
      if (item.kind === 'member') {
        const found = locations.find((l) => l.userId === item.id);
        if (found) handleSelectMember(found);
        return;
      }
      if (item.kind === 'video') {
        const found =
          locationVideos.find((v) => v.id === item.id) ??
          trailsMoments.find((v) => v.id === item.id);
        if (found) setActiveVideoModal({ snippet: found, fromStory: false });
        return;
      }
      const place = places.find((p) => p.id === item.id);
      if (place) {
        setSelectedPlaceId(place.id);
        setDrawerMode('places');
        setInspectorTab('places');
        setInspectorOpen(true);
        cameraRef.current?.flyTo({
          center: [place.longitude, place.latitude],
          zoom: 15,
          duration: 520,
        });
      }
    },
    [locations, locationVideos, trailsMoments, places],
  );

  const renderSharedChatStreamAndComposer = (compactMode: boolean, bottomSafeInset = 0) => (
    <View style={styles.flexOne}>
      <ScrollView
        ref={chatScrollRef}
        style={[styles.chatList, compactMode && { maxHeight: 248 }]}
        contentContainerStyle={styles.chatListContent}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => chatScrollRef.current?.scrollToEnd({ animated: false })}
      >
        {messagesLoading && visibleChatDisplayItems.length === 0 ? (
          <View style={[styles.chatEmptyWrap, { gap: 10 }]}>
            <ActivityIndicator size="small" color={ui.ink} />
            <Text style={styles.chatEmptyText}>
              Loading messages for {activeGroup?.name ?? 'your group'}…
            </Text>
          </View>
        ) : visibleChatDisplayItems.length === 0 ? (
          <View style={styles.chatEmptyWrap}>
            <Text style={styles.chatEmptyText}>
              {chatFilter === 'media'
                ? 'No shared media in this group yet.'
                : `No messages yet. Say hello to ${activeGroup?.name ?? 'your group'}!`}
            </Text>
          </View>
        ) : (
          visibleChatDisplayItems.map((item) => {
            if (item.isSystemAnnouncement) {
              const placeMeta = item.message.metadata;
              return (
                <View key={item.message.id}>
                  {item.showDateSeparator && (
                    <View style={styles.dateSeparator}>
                      <Text style={styles.dateSeparatorText}>{item.dateLabel}</Text>
                    </View>
                  )}
                  <View style={styles.dateSeparator}>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => {
                        if (placeMeta?.placeId) {
                          setSelectedPlaceId(placeMeta.placeId);
                        }
                        if (
                          typeof placeMeta?.latitude === 'number' &&
                          typeof placeMeta?.longitude === 'number'
                        ) {
                          programmaticCameraMoveUntilRef.current = Date.now() + 900;
                          cameraRef.current?.flyTo({
                            center: [placeMeta.longitude, placeMeta.latitude],
                            zoom: 15,
                            duration: 600,
                          });
                        }
                        if (mapViewMode === 'chat') {
                          setMapViewMode(lastNonChatModeRef.current);
                        }
                        setInspectorOpen(false);
                      }}
                      style={[
                        styles.dateSeparatorText,
                        { borderWidth: 1, borderColor: ui.border, paddingVertical: 6 },
                      ]}
                    >
                      <Text style={{ color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold }}>
                        {item.message.content}
                        {item.compactTime ? ` · ${item.compactTime}` : ''}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            }

            const avatarUri = isSafeAvatarUrl(item.message.senderAvatarUrl)
              ? item.message.senderAvatarUrl
              : null;
            const receipt = item.isMine
              ? resolveMessageDeliveryStatus(
                  item.message,
                  readCursors,
                  userProfile?.id,
                  chatMessagesById,
                )
              : null;

            return (
              <View key={item.message.id}>
                {item.showDateSeparator && (
                  <View style={styles.dateSeparator}>
                    <Text style={styles.dateSeparatorText}>{item.dateLabel}</Text>
                  </View>
                )}
                <View
                  style={[
                    styles.chatMessageRow,
                    item.isMine ? styles.chatRowMine : styles.chatRowOther,
                  ]}
                >
                  {!item.isMine && (
                    <View style={styles.chatAvatarSlot}>
                      {item.showSenderHeader ? (
                        avatarUri ? (
                          <Image source={{ uri: avatarUri }} style={styles.chatAvatarImg} />
                        ) : (
                          <View style={styles.chatAvatarFallback}>
                            <Text style={styles.chatAvatarInitials}>
                              {item.senderInitials}
                            </Text>
                          </View>
                        )
                      ) : null}
                    </View>
                  )}

                  <View
                    style={[
                      styles.chatColumn,
                      item.isMine ? styles.chatColumnMine : styles.chatColumnOther,
                    ]}
                  >
                    {item.showSenderHeader && (
                      <Text style={styles.chatMetaHeader}>
                        {item.message.senderUsername} · {item.compactTime}
                      </Text>
                    )}
                    {(() => {
                      const allAtts = item.message.attachments ?? [];
                      const visualAtts = allAtts.filter(
                        (a) => a.kind === 'image' || a.kind === 'video',
                      );
                      const nonVisualAtts = allAtts.filter(
                        (a) => a.kind !== 'image' && a.kind !== 'video',
                      );
                      const isFramelessMedia =
                        visualAtts.length > 0 && nonVisualAtts.length === 0;

                      if (isFramelessMedia) {
                        const captionBg = item.isMine
                          ? customization.mapAccents.chatBubbleStyle === 'tinted'
                            ? resolvedInterfaceTokens.accentSoftBg
                            : ui.ctaBg
                          : ui.surface;
                        const captionColor = item.isMine
                          ? customization.mapAccents.chatBubbleStyle === 'tinted'
                            ? resolvedInterfaceTokens.accentSoftText
                            : ui.ctaText
                          : ui.ink;

                        return (
                          <View style={styles.chatMediaCard}>
                            <View style={styles.chatMediaStack}>
                              {visualAtts.map((att) => {
                                const attUri = `${serverUrl}/api/realtime/groups/${encodeURIComponent(
                                  item.message.groupId,
                                )}/attachments/${encodeURIComponent(att.id)}`;
                                if (att.kind === 'image') {
                                  return (
                                    <TouchableOpacity
                                      key={att.id}
                                      activeOpacity={0.92}
                                      onPress={() => setLightboxAttachment(att)}
                                    >
                                      <Image
                                        source={{
                                          uri: attUri,
                                          headers: { Authorization: `Bearer ${accessToken}` },
                                        }}
                                        style={styles.chatAttImageFrameless}
                                        resizeMode="cover"
                                      />
                                    </TouchableOpacity>
                                  );
                                }
                                return (
                                  <MobileChatVideoCard
                                    key={att.id}
                                    uri={attUri}
                                    accessToken={accessToken}
                                    durationMs={att.durationMs}
                                    width={220}
                                    height={165}
                                    onOpenFullscreen={() =>
                                      setActiveVideoModal({
                                        snippet: {
                                          id: att.id,
                                          userId: att.uploaderId,
                                          username: item.message.senderUsername,
                                          latitude: 0,
                                          longitude: 0,
                                          isFuzzed: false,
                                          placeId: null,
                                          placeName: null,
                                          locationLabel: att.originalFilename,
                                          caption: null,
                                          mimeType: att.mimeType,
                                          byteSize: att.byteSize,
                                          durationMs: att.durationMs ?? 1000,
                                          recordedAt: att.createdAt,
                                          createdAt: att.createdAt,
                                          groupIds: [att.groupId],
                                        },
                                        fromStory: false,
                                      })
                                    }
                                  />
                                );
                              })}
                            </View>
                            {item.message.content ? (
                              <View
                                style={[
                                  styles.chatMediaCaption,
                                  { backgroundColor: captionBg },
                                ]}
                              >
                                <Text
                                  selectable
                                  style={[styles.chatBody, { color: captionColor }]}
                                >
                                  {item.message.content}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        );
                      }

                      return (
                        <View
                          style={[
                            styles.chatBubble,
                            item.isMine
                              ? customization.mapAccents.chatBubbleStyle === 'tinted'
                                ? {
                                    backgroundColor: resolvedInterfaceTokens.accentSoftBg,
                                    borderWidth: 1,
                                    borderColor: resolvedInterfaceTokens.accentBorder,
                                    borderBottomRightRadius: 4,
                                  }
                                : styles.chatBubbleMine
                              : styles.chatBubbleOther,
                          ]}
                        >
                          {allAtts.length > 0 && (
                            <View style={{ gap: 6, marginBottom: item.message.content ? 6 : 0 }}>
                              {allAtts.map((att) => {
                                const attUri = `${serverUrl}/api/realtime/groups/${encodeURIComponent(
                                  item.message.groupId,
                                )}/attachments/${encodeURIComponent(att.id)}`;
                                if (att.kind === 'image') {
                                  return (
                                    <TouchableOpacity
                                      key={att.id}
                                      activeOpacity={0.9}
                                      onPress={() => setLightboxAttachment(att)}
                                    >
                                      <Image
                                        source={{
                                          uri: attUri,
                                          headers: { Authorization: `Bearer ${accessToken}` },
                                        }}
                                        style={styles.chatAttImage}
                                        resizeMode="cover"
                                      />
                                    </TouchableOpacity>
                                  );
                                }
                                if (att.kind === 'audio') {
                                  return (
                                    <MobileAudioAttachmentRow
                                      key={att.id}
                                      uri={attUri}
                                      accessToken={accessToken}
                                      filename={att.originalFilename}
                                      durationMs={att.durationMs}
                                      isMine={item.isMine}
                                      ui={ui}
                                    />
                                  );
                                }
                                if (att.kind === 'video') {
                                  return (
                                    <View key={att.id} style={styles.chatAttInlineVideoWrap}>
                                      <MobileChatVideoCard
                                        uri={attUri}
                                        accessToken={accessToken}
                                        durationMs={att.durationMs}
                                        width={220}
                                        height={165}
                                        onOpenFullscreen={() =>
                                          setActiveVideoModal({
                                            snippet: {
                                              id: att.id,
                                              userId: att.uploaderId,
                                              username: item.message.senderUsername,
                                              latitude: 0,
                                              longitude: 0,
                                              isFuzzed: false,
                                              placeId: null,
                                              placeName: null,
                                              locationLabel: att.originalFilename,
                                              caption: null,
                                              mimeType: att.mimeType,
                                              byteSize: att.byteSize,
                                              durationMs: att.durationMs ?? 1000,
                                              recordedAt: att.createdAt,
                                              createdAt: att.createdAt,
                                              groupIds: [att.groupId],
                                            },
                                            fromStory: false,
                                          })
                                        }
                                      />
                                    </View>
                                  );
                                }
                                return (
                                  <TouchableOpacity
                                    key={att.id}
                                    activeOpacity={0.85}
                                    onPress={() => void Linking.openURL(attUri).catch(() => {})}
                                    style={[
                                      styles.chatAttFileCard,
                                      item.isMine && styles.chatAttFileCardMine,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.chatAttFileName,
                                        item.isMine && styles.chatBodyMine,
                                      ]}
                                      numberOfLines={1}
                                    >
                                      {att.originalFilename}
                                    </Text>
                                    <Text
                                      style={[
                                        styles.chatAttFileSize,
                                        item.isMine && styles.chatAttFileSizeMine,
                                      ]}
                                    >
                                      {formatMobileBytes(att.byteSize)}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          )}
                          {item.message.content ? (
                            <Text
                              selectable
                              style={[
                                styles.chatBody,
                                item.isMine
                                  ? customization.mapAccents.chatBubbleStyle === 'tinted'
                                    ? { color: resolvedInterfaceTokens.accentSoftText }
                                    : styles.chatBodyMine
                                  : styles.chatBodyOther,
                              ]}
                            >
                              {item.message.content}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })()}
                    {item.isMine && receipt ? (
                      <View
                        style={[
                          styles.chatReceiptRow,
                          styles.chatTimeFooterMine,
                        ]}
                      >
                        {item.compactTime ? (
                          <Text style={styles.chatTimeFooter}>
                            {item.compactTime} ·
                          </Text>
                        ) : null}
                        {receipt.status === 'sending' ? (
                          <Text style={styles.chatTimeFooter}>Sending…</Text>
                        ) : receipt.status === 'failed' ? (
                          <Text style={[styles.chatTimeFooter, { color: ui.errorText }]}>
                            Failed to send
                          </Text>
                        ) : receipt.status === 'read' ? (
                          <>
                            <CheckCheck
                              size={12}
                              color="#10b981"
                              strokeWidth={1.5}
                            />
                            <Text style={styles.chatTimeFooter}>
                              Read by{' '}
                              {receipt.readers
                                .slice(0, 2)
                                .map((r) => r.username)
                                .join(', ')}
                              {receipt.readers.length > 2
                                ? ` +${receipt.readers.length - 2}`
                                : ''}
                            </Text>
                          </>
                        ) : (
                          <>
                            <Check
                              size={12}
                              color={ui.inkMuted}
                              strokeWidth={1.5}
                            />
                            <Text style={styles.chatTimeFooter}>Sent</Text>
                          </>
                        )}
                      </View>
                    ) : !item.showSenderHeader && item.compactTime ? (
                      <Text style={styles.chatTimeFooter}>
                        {item.compactTime}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {(pendingAttachments.length > 0 || uploadingAttachment || chatAttachmentError) && (
        <View style={styles.pendingAttBar}>
          {chatAttachmentError ? (
            <Text selectable style={styles.errorText}>
              {chatAttachmentError}
            </Text>
          ) : null}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, alignItems: 'center' }}
          >
            {pendingAttachments.map((att) => (
              <View key={att.id} style={styles.pendingAttChip}>
                <Text numberOfLines={1} style={styles.pendingAttText}>
                  {att.originalFilename}
                </Text>
                <TouchableOpacity
                  onPress={() =>
                    setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                >
                  <X size={12} color={ui.errorText} />
                </TouchableOpacity>
              </View>
            ))}
            {uploadingAttachment && (
              <View style={styles.pendingAttChip}>
                <ActivityIndicator size="small" color={ui.ink} />
                <Text style={styles.pendingAttText}>Uploading…</Text>
              </View>
            )}
          </ScrollView>
        </View>
      )}

      <View
        style={[
          styles.chatComposer,
          { paddingBottom: (compactMode ? 10 : 12) + bottomSafeInset },
        ]}
      >
        <TouchableOpacity
          style={styles.chatToolBtn}
          disabled={!activeGroup || audioRecorderState.isRecording}
          accessibilityLabel="Attach photo"
          onPress={() =>
            Alert.alert('Attach Photo', 'Choose photo source', [
              { text: 'Photo Library', onPress: () => void handlePickChatPhoto(false) },
              { text: 'Camera', onPress: () => void handlePickChatPhoto(true) },
              { text: 'Cancel', style: 'cancel' },
            ])
          }
        >
          <CameraIcon size={16} color={ui.ink} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.chatToolBtn}
          disabled={!activeGroup || audioRecorderState.isRecording}
          accessibilityLabel="Attach file"
          onPress={() => void handlePickChatDocument()}
        >
          <Paperclip size={16} color={ui.ink} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.chatToolBtn,
            audioRecorderState.isRecording && styles.chatToolBtnRecording,
          ]}
          disabled={!activeGroup}
          accessibilityLabel={
            audioRecorderState.isRecording ? 'Stop voice memo' : 'Record voice memo'
          }
          onPress={() => void handleToggleVoiceRecord()}
        >
          {audioRecorderState.isRecording ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <Square size={12} color="#ffffff" fill="#ffffff" />
              <Text style={{ color: '#ffffff', fontSize: 10, fontFamily: APP_FONTS.bold }}>
                {Math.floor((audioRecorderState.durationMillis || 0) / 1000)}s
              </Text>
            </View>
          ) : (
            <Mic size={16} color={ui.ink} />
          )}
        </TouchableOpacity>
        {audioRecorderState.isRecording && (
          <TouchableOpacity
            style={styles.chatToolBtn}
            accessibilityLabel="Cancel voice memo"
            onPress={() => void handleCancelVoiceRecord()}
          >
            <X size={15} color={ui.errorText} />
          </TouchableOpacity>
        )}
        <TextInput
          style={styles.chatInput}
          value={chatText}
          onChangeText={setChatText}
          placeholder={activeGroup ? 'Message group...' : 'Select a group'}
          placeholderTextColor={ui.placeholder}
          returnKeyType="send"
          onSubmitEditing={() => void handleSendChat()}
        />
        <TouchableOpacity
          style={[
            styles.sendIconBtn,
            (!activeGroup ||
              uploadingAttachment ||
              (!chatText.trim() && pendingAttachments.length === 0)) &&
              styles.sendIconBtnDisabled,
          ]}
          disabled={
            !activeGroup ||
            uploadingAttachment ||
            (!chatText.trim() && pendingAttachments.length === 0)
          }
          accessibilityLabel="Send message"
          onPress={() => void handleSendChat()}
        >
          <ArrowUp size={16} color={ui.ctaText} strokeWidth={2.5} />
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: mobileTokens.palette.canvas },
      ]}
    >
      <View style={styles.map}>
      <Map
        ref={mapViewRef}
        style={styles.map}
        mapStyle={mapStyle}
        compass={false}
        logo={false}
        attribution={false}
        onDidFinishLoadingMap={() => {
          void refreshMapPlaceFeatures();
        }}
        onRegionIsChanging={(ev) => {
          const vs = ev.nativeEvent;
          if (timelapseFollowUserId && Date.now() > programmaticCameraMoveUntilRef.current) {
            setTimelapseFollowUserId(null);
          }
          cameraViewRef.current = {
            center: [vs.center[0], vs.center[1]],
            zoom: vs.zoom,
            bearing: vs.bearing,
          };
          const norm = normalizeBearingDegrees(vs.bearing);
          const wasVisible = Math.abs(mapBearingRef.current) > 2;
          const isVisible = Math.abs(norm) > 2;
          if (Math.abs(norm - mapBearingRef.current) >= 1.2 || wasVisible !== isVisible) {
            mapBearingRef.current = norm;
            setMapBearing(norm);
          }
          const now = Date.now();
          if (now - lastClusterSnapshotAtRef.current >= 90) {
            lastClusterSnapshotAtRef.current = now;
            setCameraSnapshot({
              center: [vs.center[0], vs.center[1]],
              zoom: vs.zoom,
              bearing: vs.bearing,
            });
          }
        }}
        onRegionDidChange={(ev) => {
          const vs = ev.nativeEvent;
          const nextCamera: MobileCameraSnapshot = {
            center: [vs.center[0], vs.center[1]],
            zoom: vs.zoom,
            bearing: vs.bearing,
          };
          cameraViewRef.current = {
            center: nextCamera.center,
            zoom: nextCamera.zoom,
            bearing: vs.bearing,
          };
          setCameraSnapshot(nextCamera);
          const norm = normalizeBearingDegrees(vs.bearing);
          mapBearingRef.current = norm;
          setMapBearing(norm);
          hasSavedViewportRef.current = true;
          void refreshMapPlaceFeatures();
          hasAutoFramedRef.current = true;
          schedulePersistViewport();
        }}
        onPress={(ev) => {
          if (groupPopoverOpen) setGroupPopoverOpen(false);
          if (menuOpen) setMenuOpen(false);
          if (mobileControlsOpen) {
            setMobileControlsOpen(false);
            setMobileControlsView('main');
          }
          if (openClusterId && Date.now() - lastClusterPressAtRef.current > 320) {
            setOpenClusterId(null);
          }
          if (pickingTripStop) {
            const [lng, lat] = ev.nativeEvent.lngLat;
            setPickedTripStopCoords({ latitude: lat, longitude: lng, nonce: Date.now() });
            setPickingTripStop(false);
            setTrailsSubTab('trips');
            setTrailsPanelOpen(true);
            return;
          }
          if (pickingVideoCoords) {
            const [lng, lat] = ev.nativeEvent.lngLat;
            setPickedVideoCoords({ latitude: lat, longitude: lng });
            setPickingVideoCoords(false);
            setShareVideoModalOpen(true);
            return;
          }
          if (!pickingPlaceCoords) {
            if (selectedTrailPoint) setSelectedTrailPoint(null);
            return;
          }
          const [lng, lat] = ev.nativeEvent.lngLat;
          setPlaceDraftCoord({ latitude: lat, longitude: lng });
          setPickingPlaceCoords(false);
          setDrawerMode('places');
          setPlaceFormOpen(true);
          setInspectorTab('places');
          setInspectorOpen(true);
        }}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: centerCoord,
            zoom: 11,
          }}
        />
        <GeoJSONSource
          id="world-land-src"
          data={WORLD_LAND_GEOJSON as unknown as GeoJSON.FeatureCollection}
        >
          <Layer
            id="world-land-fill"
            type="fill"
            beforeId="earth"
            maxzoom={8}
            paint={{
              'fill-color': resolvedMapTheme === 'dark' ? '#161b24' : '#efeee9',
              'fill-opacity': ['interpolate', ['linear'], ['zoom'], 0, 1, 6, 0.96, 7.5, 0],
            }}
          />
          <Layer
            id="world-land-border"
            type="line"
            beforeId="earth"
            maxzoom={8}
            paint={{
              'line-color': resolvedMapTheme === 'dark' ? '#2c3647' : '#c6cbd4',
              'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 5, 1.0],
              'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 6, 0.7, 7.5, 0],
            }}
          />
        </GeoJSONSource>
        {showTerminator && (
          <GeoJSONSource id="solar-terminator-src" data={terminatorGeoJson}>
            <Layer
              id="solar-terminator-night"
              type="fill"
              beforeId="buildings-housenumbers"
              filter={['==', ['get', 'band'], 'night']}
              paint={{
                'fill-color': resolvedMapTheme === 'dark' ? '#020612' : '#0a162c',
                'fill-antialias': false,
                'fill-outline-color': 'rgba(0, 0, 0, 0)',
                'fill-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  0,
                  resolvedMapTheme === 'dark' ? 0.44 : 0.34,
                  6,
                  resolvedMapTheme === 'dark' ? 0.4 : 0.31,
                  9,
                  resolvedMapTheme === 'dark' ? 0.24 : 0.19,
                  12,
                  resolvedMapTheme === 'dark' ? 0.13 : 0.1,
                ],
              }}
            />
            <Layer
              id="solar-terminator-astronomical"
              type="fill"
              beforeId="buildings-housenumbers"
              filter={['==', ['get', 'band'], 'astronomical']}
              paint={{
                'fill-color': resolvedMapTheme === 'dark' ? '#0d1736' : '#1e2b54',
                'fill-antialias': false,
                'fill-outline-color': 'rgba(0, 0, 0, 0)',
                'fill-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  0,
                  resolvedMapTheme === 'dark' ? 0.34 : 0.27,
                  6,
                  resolvedMapTheme === 'dark' ? 0.3 : 0.24,
                  9,
                  resolvedMapTheme === 'dark' ? 0.18 : 0.15,
                  12,
                  resolvedMapTheme === 'dark' ? 0.09 : 0.07,
                ],
              }}
            />
            <Layer
              id="solar-terminator-nautical"
              type="fill"
              beforeId="buildings-housenumbers"
              filter={['==', ['get', 'band'], 'nautical']}
              paint={{
                'fill-color': resolvedMapTheme === 'dark' ? '#43306b' : '#5e4082',
                'fill-antialias': false,
                'fill-outline-color': 'rgba(0, 0, 0, 0)',
                'fill-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  0,
                  resolvedMapTheme === 'dark' ? 0.25 : 0.21,
                  6,
                  resolvedMapTheme === 'dark' ? 0.22 : 0.19,
                  9,
                  resolvedMapTheme === 'dark' ? 0.14 : 0.12,
                  12,
                  resolvedMapTheme === 'dark' ? 0.06 : 0.05,
                ],
              }}
            />
            <Layer
              id="solar-terminator-civil"
              type="fill"
              beforeId="buildings-housenumbers"
              filter={['==', ['get', 'band'], 'civil']}
              paint={{
                'fill-color': resolvedMapTheme === 'dark' ? '#d96b2b' : '#eb7634',
                'fill-antialias': false,
                'fill-outline-color': 'rgba(0, 0, 0, 0)',
                'fill-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  0,
                  resolvedMapTheme === 'dark' ? 0.2 : 0.18,
                  6,
                  resolvedMapTheme === 'dark' ? 0.18 : 0.16,
                  9,
                  resolvedMapTheme === 'dark' ? 0.11 : 0.1,
                  12,
                  resolvedMapTheme === 'dark' ? 0.05 : 0.04,
                ],
              }}
            />
            <Layer
              id="solar-terminator-horizon"
              type="line"
              beforeId="buildings-housenumbers"
              filter={['==', ['get', 'band'], 'horizon']}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedMapTheme === 'dark' ? '#f59e0b' : '#f97316',
                'line-width': ['interpolate', ['linear'], ['zoom'], 0, 2.2, 6, 1.7, 11, 1.0],
                'line-blur': ['interpolate', ['linear'], ['zoom'], 0, 3.0, 6, 2.4, 11, 1.5],
                'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.72, 6, 0.56, 9, 0.28, 12, 0.1],
              }}
            />
          </GeoJSONSource>
        )}
        <GeoJSONSource id="places-zones-src" data={placesGeoJson}>
          <Layer
            id="places-zones-fill"
            type="fill"
            paint={{
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.11,
            }}
          />
          <Layer
            id="places-zones-outline"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 1.75,
              'line-opacity': 0.72,
              'line-dasharray': [3, 2],
            }}
          />
        </GeoJSONSource>
        <GeoJSONSource id="fuzzed-zones-src" data={fuzzedZonesGeoJson}>
          <Layer
            id="fuzzed-zones-fill"
            type="fill"
            paint={{
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.14,
            }}
          />
          <Layer
            id="fuzzed-zones-outline"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 1.75,
              'line-opacity': 0.65,
              'line-dasharray': [3, 2],
            }}
          />
        </GeoJSONSource>
        <GeoJSONSource
          id="member-trail-src"
          data={memberTrailGeoJson as unknown as GeoJSON.FeatureCollection}
          onPress={(ev) => {
            const pointFeat = ev.nativeEvent.features?.find(
              (f) => f?.geometry?.type === 'Point' && f?.properties?.kind === 'stop',
            );
            if (!pointFeat || pointFeat.geometry.type !== 'Point') return;
            ev.stopPropagation();
            const [lon, lat] = pointFeat.geometry.coordinates as [number, number];
            const props = (pointFeat.properties ?? {}) as Record<string, unknown>;
            const details = resolveTrailPointDetails({
              latitude: lat,
              longitude: lon,
              username: typeof props.username === 'string' ? props.username : undefined,
              firstRecordedAt:
                typeof props.firstRecordedAt === 'string' ? props.firstRecordedAt : undefined,
              lastRecordedAt:
                typeof props.lastRecordedAt === 'string' ? props.lastRecordedAt : undefined,
              pingCount:
                typeof props.pingCount === 'number'
                  ? props.pingCount
                  : Number(props.pingCount ?? 1) || 1,
              stayDurationMs:
                typeof props.stayDurationMs === 'number'
                  ? props.stayDurationMs
                  : Number.isFinite(Number(props.stayDurationMs))
                    ? Number(props.stayDurationMs)
                    : undefined,
              durationLabel:
                typeof props.durationLabel === 'string' ? props.durationLabel : undefined,
              isDwell:
                typeof props.isDwell === 'boolean'
                  ? props.isDwell
                  : props.isDwell === 'true'
                    ? true
                    : props.isDwell === 'false'
                      ? false
                      : undefined,
              isFuzzed:
                typeof props.isFuzzed === 'boolean'
                  ? props.isFuzzed
                  : props.isFuzzed === 'true',
              activityMode:
                typeof props.activityMode === 'string' && props.activityMode in TRAIL_ACTIVITY_META
                  ? (props.activityMode as TrailActivityMode)
                  : undefined,
              matchedPlaceName:
                typeof props.matchedPlaceName === 'string'
                  ? props.matchedPlaceName
                  : props.matchedPlaceName === null
                    ? null
                    : undefined,
              matchedPlaceIsPrivate:
                typeof props.matchedPlaceIsPrivate === 'boolean'
                  ? props.matchedPlaceIsPrivate
                  : props.matchedPlaceIsPrivate === 'true',
              places,
            });
            setSelectedTrailPoint({ ...details, latitude: lat, longitude: lon });
          }}
        >
          <Layer
            id="member-trail-fuzz-fill"
            type="fill"
            filter={['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'kind'], 'fuzz-zone']]}
            paint={{
              'fill-color': '#f59e0b',
              'fill-opacity': 0.14,
            }}
          />
          <Layer
            id="member-trail-fuzz-line"
            type="line"
            filter={['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'kind'], 'fuzz-zone']]}
            paint={{
              'line-color': '#f59e0b',
              'line-width': 1.5,
              'line-opacity': 0.75,
              'line-dasharray': [2, 2],
            }}
          />
          <Layer
            id="member-trail-line"
            type="line"
            filter={['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'road']]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': colorTrailsByActivity
                ? ([
                    'match',
                    ['get', 'activityMode'],
                    'walking',
                    activityColors.walking,
                    'running',
                    activityColors.running,
                    'cycling',
                    activityColors.cycling,
                    'transit',
                    activityColors.transit,
                    'driving',
                    activityColors.driving,
                    'stationary',
                    activityColors.stationary,
                    resolvedFallbackTrailColor,
                  ] as unknown as string)
                : resolvedFallbackTrailColor,
              'line-width': 3.5,
              'line-opacity': 0.9,
            }}
          />
          <Layer
            id="member-trail-direct-line"
            type="line"
            filter={['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'direct']]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': colorTrailsByActivity
                ? ([
                    'match',
                    ['get', 'activityMode'],
                    'walking',
                    activityColors.walking,
                    'running',
                    activityColors.running,
                    'cycling',
                    activityColors.cycling,
                    'transit',
                    activityColors.transit,
                    'driving',
                    activityColors.driving,
                    'stationary',
                    activityColors.stationary,
                    resolvedFallbackTrailColor,
                  ] as unknown as string)
                : resolvedFallbackTrailColor,
              'line-width': 2.5,
              'line-opacity': 0.78,
              'line-dasharray': [2, 1.5],
            }}
          />
          <Layer
            id="member-trail-spur-line"
            type="line"
            filter={['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'spur']]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': resolvedMapTheme === 'dark' ? '#a1a1aa' : '#52525b',
              'line-width': 1.75,
              'line-opacity': 0.6,
              'line-dasharray': [1.2, 1.5],
            }}
          />
          <Layer
            id="member-trail-chevrons"
            type="symbol"
            minzoom={10.5}
            filter={[
              'all',
              ['==', ['geometry-type'], 'LineString'],
              ['in', ['get', 'kind'], ['literal', ['road', 'direct']]],
            ]}
            layout={{
              'symbol-placement': 'line',
              'symbol-spacing': 110,
              'text-field': '›',
              'text-font': ['PlusJakartaSans-SemiBold'],
              'text-size': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10.5,
                11,
                14,
                13,
                17,
                15,
              ],
              'text-rotation-alignment': 'map',
              'text-keep-upright': false,
              'text-allow-overlap': false,
              'text-ignore-placement': false,
              'text-padding': 8,
            }}
            paint={{
              'text-color': resolvedMapTheme === 'dark' ? '#09090b' : '#ffffff',
              'text-halo-color': resolvedMapTheme === 'dark' ? '#f4f4f5' : '#18181b',
              'text-halo-width': 0.65,
              'text-opacity': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10.5,
                0.65,
                12,
                0.9,
              ],
            }}
          />
          <Layer
            id="member-trail-points"
            type="circle"
            filter={['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'kind'], 'stop']]}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                [
                  'case',
                  ['boolean', ['get', 'isDwell'], true],
                  ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 3.8, 3.2],
                  0,
                ],
                13,
                [
                  'case',
                  ['boolean', ['get', 'isDwell'], true],
                  ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 4.8, 4.0],
                  0,
                ],
                14.8,
                [
                  'case',
                  ['boolean', ['get', 'isDwell'], true],
                  ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 5.4, 4.5],
                  2.5,
                ],
                16,
                [
                  'case',
                  ['boolean', ['get', 'isDwell'], true],
                  ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 5.8, 4.8],
                  3.2,
                ],
              ],
              'circle-color': resolvedMapTheme === 'dark' ? '#09090b' : '#ffffff',
              'circle-stroke-color': resolvedMapTheme === 'dark' ? '#f4f4f5' : '#18181b',
              'circle-stroke-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                14.2,
                ['case', ['boolean', ['get', 'isDwell'], true], 2, 0],
                14.8,
                ['case', ['boolean', ['get', 'isDwell'], true], 2, 1.15],
              ],
              'circle-stroke-opacity': [
                'interpolate',
                ['linear'],
                ['zoom'],
                14.2,
                ['case', ['boolean', ['get', 'isDwell'], true], 1, 0],
                14.8,
                ['case', ['boolean', ['get', 'isDwell'], true], 1, 0.85],
              ],
              'circle-opacity': [
                'interpolate',
                ['linear'],
                ['zoom'],
                14.2,
                ['case', ['boolean', ['get', 'isDwell'], true], 1, 0],
                14.8,
                ['case', ['boolean', ['get', 'isDwell'], true], 1, 0.78],
              ],
            }}
          />
        </GeoJSONSource>

        {places
          .filter((place) => !clusteredKeys.has(`place:${place.id}`))
          .map((place) => (
          <Marker
            key={`place-${place.id}`}
            id={`place-${place.id}`}
            lngLat={[place.longitude, place.latitude]}
            onPress={() => {
              lastClusterPressAtRef.current = Date.now();
              setSelectedPlaceId(place.id);
              setDrawerMode('places');
              setInspectorTab('places');
              setInspectorOpen(true);
              cameraRef.current?.flyTo({
                center: [place.longitude, place.latitude],
                zoom: 14.8,
                duration: 550,
              });
            }}
          >
            <View style={styles.marker}>
              <Text
                style={[
                  styles.placeMarkerLabel,
                  place.isPrivate ? styles.placeMarkerPrivate : styles.placeMarkerGroup,
                ]}
              >
                {place.name}
                {place.isPrivate ? ' · Private' : ''}
              </Text>
              <View
                style={[
                  styles.placeMarkerDot,
                  {
                    borderColor: place.isPrivate
                      ? customization.mapAccents.privatePlaceColor
                      : customization.mapAccents.groupPlaceColor,
                  },
                ]}
              />
            </View>
          </Marker>
        ))}

        {placeDraftCoord && (
          <Marker
            id="place-draft-pin"
            lngLat={[placeDraftCoord.longitude, placeDraftCoord.latitude]}
          >
            <View style={styles.marker}>
              <Text style={styles.selfMarkerLabel}>{placeName.trim() || 'New Place'}</Text>
              <View style={styles.draftPlacePin} />
            </View>
          </Marker>
        )}

        {showSelfMarker && selfCoord && (
          <Marker id="self-live" lngLat={selfCoord}>
            <View style={styles.marker}>
              <Text style={styles.selfMarkerLabel}>You</Text>
              {selfAvatarUrl ? (
                <View style={[styles.avatarRingSelf, { borderColor: selfHaloColor }]}>
                  <Image source={{ uri: selfAvatarUrl }} style={styles.markerAvatarImg} />
                </View>
              ) : (
                <View
                  style={[
                    styles.selfMarkerHalo,
                    { backgroundColor: hexToRgba(selfHaloColor, 0.25) },
                  ]}
                >
                  <View style={[styles.selfMarkerDot, { backgroundColor: selfHaloColor }]} />
                </View>
              )}
            </View>
          </Marker>
        )}

        {!(drawerMode === 'trails' && mobileTimelapseFrame) &&
          locations
            .filter((loc) => !clusteredKeys.has(`member:${loc.userId}`))
            .map((loc) => {
          const pinAvatar =
            loc.avatarUrl ?? (loc.userId === myUserId ? userProfile?.avatarUrl : null) ?? null;
          const safePinAvatar = isSafeAvatarUrl(pinAvatar) ? pinAvatar : null;
          const rawHalo =
            loc.haloColor ?? (loc.userId === myUserId ? userProfile?.haloColor : null) ?? null;
          const resolvedHalo = isSafeHexColor(rawHalo)
            ? rawHalo
            : loc.isFuzzed
              ? DEFAULT_FUZZED_HALO_COLOR
              : DEFAULT_EXACT_HALO_COLOR;
          const isSelected = selectedMemberId === loc.userId;
          return (
            <Marker
              key={loc.userId}
              id={loc.userId}
              lngLat={[loc.longitude, loc.latitude]}
              onPress={() => {
                lastClusterPressAtRef.current = Date.now();
                handleSelectMember(loc);
              }}
            >
              <View style={styles.marker}>
                <Text style={[styles.markerLabel, isSelected && styles.markerLabelSelected]}>
                  {loc.username}
                  {loc.isFuzzed ? ' (~1km)' : ''}
                </Text>
                {safePinAvatar ? (
                  <View
                    style={[
                      styles.avatarRing,
                      { borderColor: resolvedHalo },
                      isSelected && styles.avatarRingSelected,
                    ]}
                  >
                    <Image source={{ uri: safePinAvatar }} style={styles.markerAvatarImg} />
                  </View>
                ) : (
                  <View
                    style={[styles.markerHalo, { backgroundColor: hexToRgba(resolvedHalo, 0.24) }]}
                  >
                    <View style={[styles.markerDot, { backgroundColor: resolvedHalo }]} />
                  </View>
                )}
              </View>
            </Marker>
          );
        })}

        {drawerMode === 'trails' &&
          mobileTimelapseFrame?.markers.map((m) => {
            const dotColor = m.isFuzzed
              ? '#f59e0b'
              : m.activityMode
                ? activityColors[m.activityMode]
                : resolvedFallbackTrailColor;
            return (
              <Marker key={`tl-${m.userId}`} id={`tl-${m.userId}`} lngLat={[m.longitude, m.latitude]}>
                <View style={styles.marker}>
                  <Text
                    style={[
                      styles.markerLabel,
                      m.isFuzzed && { borderColor: '#f59e0b', borderWidth: 1.5 },
                    ]}
                  >
                    {m.isFuzzed ? `${m.username} · Fuzzed` : m.username}
                  </Text>
                  <View style={[styles.markerHalo, { backgroundColor: hexToRgba(dotColor, 0.25) }]}>
                    <View style={[styles.markerDot, { backgroundColor: dotColor }]} />
                  </View>
                </View>
              </Marker>
            );
          })}

        {(drawerMode === 'trails'
          ? trailsMoments.filter((v) => !activeTrailUserId || v.userId === activeTrailUserId)
          : locationVideos
        )
          .filter((snippet) => !clusteredKeys.has(`video:${snippet.id}`))
          .map((snippet) => {
          const isActiveMoment = Boolean(
            drawerMode === 'trails' && activeMobileMoment?.id === snippet.id,
          );
          const isPhotoMoment = snippet.mimeType.startsWith('image/');
          const durSec = Math.max(1, Math.round(snippet.durationMs / 1000));
          const contextLabel = snippet.isFuzzed
            ? '~1 km zone'
            : snippet.placeName ||
              snippet.locationLabel ||
              (isPhotoMoment ? 'Photo moment' : 'Video moment');
          return (
            <Marker
              key={`vid-${snippet.id}`}
              id={`vid-${snippet.id}`}
              lngLat={[snippet.longitude, snippet.latitude]}
              onPress={() => {
                lastClusterPressAtRef.current = Date.now();
                setActiveVideoModal({ snippet, fromStory: false });
              }}
            >
              <View style={styles.marker}>
                {isActiveMoment && (
                  <View style={styles.videoCalloutCard}>
                    <Text style={styles.videoCalloutTitle} numberOfLines={1}>
                      {isPhotoMoment
                        ? `${snippet.username} · Photo`
                        : `${snippet.username} · ${durSec}s`}
                    </Text>
                    <Text style={styles.videoCalloutSub} numberOfLines={1}>
                      {snippet.caption?.trim() ? snippet.caption.trim() : contextLabel}
                    </Text>
                  </View>
                )}
                <View
                  style={[
                    styles.videoPinCircle,
                    snippet.isFuzzed && styles.videoPinFuzzed,
                    isActiveMoment && styles.videoPinActive,
                  ]}
                >
                  {isPhotoMoment ? (
                    <CameraIcon size={13} color="#ffffff" strokeWidth={2.2} />
                  ) : (
                    <Text style={styles.videoPinPlayText}>▶</Text>
                  )}
                </View>
                <Text style={styles.videoPinDuration}>
                  {isPhotoMoment ? 'Photo' : snippet.isFuzzed ? `~${durSec}s` : `${durSec}s`}
                </Text>
              </View>
            </Marker>
          );
        })}

        {animatedClusterSlots.map((slot) => (
          <AnimatedClusterMarker
            key={slot.slotId}
            slot={slot}
            tokens={mobileTokens}
            active={!slot.isGhost && openClusterId === slot.cluster.clusterId}
            displayLabel={clusterLabelMap.get(slot.cluster.clusterId)?.label}
            onPress={() => handlePressClusterPill(slot.cluster)}
          />
        ))}
      </Map>
      </View>

      {/* Focus Mode Top Simulated Clock Badge */}
      {drawerMode === 'trails' && timelapseFocusMode && !mobileTimelapseTimeline.isEmpty && (
        <View
          style={{
            position: 'absolute',
            top: Math.max(insets.top + 8, 40),
            alignSelf: 'center',
            zIndex: 25,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: ui.border,
            backgroundColor: resolvedMapTheme === 'dark' ? 'rgba(24,24,27,0.94)' : 'rgba(255,255,255,0.96)',
            paddingHorizontal: 14,
            paddingVertical: 7,
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              backgroundColor: timelapsePlaying ? '#10b981' : '#a1a1aa',
            }}
          />
          <Text
            style={{
              color: ui.ink,
              fontSize: 12,
              fontFamily: APP_FONTS.mono,
            }}
          >
            {formatDateAndClock(mobileCurrentRealMs)}
          </Text>
        </View>
      )}

      {/* Top-Left Calm Capsule & Progressive Disclosure Popovers (exact web mobile copy) */}
      {!timelapseFocusMode && mapViewMode !== 'chat' && (
      <View
        style={[styles.topOverlay, { top: Math.max(insets.top + 8, 14) }]}
        pointerEvents="box-none"
      >
        <TopMapCapsule
          tokens={mobileTokens}
          activeGroup={activeGroup}
          groups={groups}
          groupPopoverOpen={groupPopoverOpen}
          menuOpen={menuOpen}
          privacySavingMode={privacySavingMode}
          pickingPlaceCoords={pickingPlaceCoords}
          pickingVideoCoords={pickingVideoCoords}
          username={userProfile?.username ?? ''}
          email={userProfile?.email}
          serverHostLabel={formatServerHostLabel(serverUrl)}
          avatarUrl={selfAvatarUrl}
          offlineCacheLabel={
            cacheInfo?.exists ? formatCacheBytes(cacheInfo.sizeBytes) : 'Download'
          }
          shareLinksLabel={
            !shareLinksEnabled
              ? 'Disabled'
              : shareLinks.length > 0
                ? `${shareLinks.length} active`
                : 'Create'
          }
          permissionLabel={
            permissionInfo?.level === 'always'
              ? 'Always'
              : permissionInfo?.level === 'foreground'
                ? 'While using'
                : permissionInfo?.level === 'denied'
                  ? 'Not granted'
                  : 'Manage'
          }
          appVersionLabel={
            appVersionInfo?.updateAvailable
              ? `v${INSTALLED_APP_VERSION} → v${appVersionInfo.latestMobileVersion}`
              : ''
          }
          appVersionMono={Boolean(appVersionInfo?.updateAvailable)}
          updateCheckState={
            appVersionInfo?.updateAvailable && updateCheckState === 'idle'
              ? 'behind'
              : updateCheckState
          }
          feedbackMessage={hubStatusMsg}
          onCancelPicking={() => {
            if (pickingTripStop) {
              setPickingTripStop(false);
              setTrailsSubTab('trips');
              setTrailsPanelOpen(true);
              setResumeTripEditorNonce((n) => n + 1);
            } else if (pickingVideoCoords) {
              setPickingVideoCoords(false);
              setShareVideoModalOpen(true);
            } else {
              setPickingPlaceCoords(false);
              setDrawerMode('places');
              setInspectorTab('places');
              setInspectorOpen(true);
            }
          }}
          onToggleGroupPopover={() => {
            setMenuOpen(false);
            setMobileControlsOpen(false);
            setOpenClusterId(null);
            setGroupPopoverOpen((v) => {
              const next = !v;
              if (next) {
                setInspectorOpen(false);
                setTrailsPanelOpen(false);
              }
              return next;
            });
          }}
          onToggleMenu={() => {
            setGroupPopoverOpen(false);
            setMobileControlsOpen(false);
            setOpenClusterId(null);
            setHubStatusMsg(null);
            setMenuOpen((v) => {
              const next = !v;
              if (next) {
                setInspectorOpen(false);
                setTrailsPanelOpen(false);
              }
              return next;
            });
          }}
          onSelectGroup={(groupId) => {
            setActiveGroupId(groupId);
            void saveStoredConfig({ activeGroupId: groupId });
            setOpenClusterId(null);
            setCameraHistory([]);
            setGroupPopoverOpen(false);
          }}
          onCreateGroup={handleCreateGroup}
          onChangePrivacy={(mode) => void handlePrivacyChange(mode)}
          onOpenJoinQr={() => {
            setGroupPopoverOpen(false);
            openJoinQrModal(false);
          }}
          onOpenOfflineMaps={() => {
            setMenuOpen(false);
            void openOfflineCacheModal();
          }}
          onOpenShareLinks={() => {
            setMenuOpen(false);
            handleOpenShareLinksModal();
          }}
          onOpenLocationPermission={() => {
            setMenuOpen(false);
            setLocationPromptMsg(null);
            setLocationPromptOpen(true);
          }}
          onOpenAccount={() => {
            setMenuOpen(false);
            openAccountModal();
          }}
          onCheckUpdates={() => void handleCheckOta()}
          onSignOut={async () => {
            setMenuOpen(false);
            await stopBackgroundTracking().catch(() => {});
            await clearSessionConfig();
            onSignedOut();
          }}
        />

        {/* Actionable-only Banners (Chat notification, App update, Tile download) */}
        {(() => {
          const showAppUpdate = Boolean(
            appVersionInfo?.updateAvailable &&
              (appVersionInfo.updateRequired ||
                dismissedAppUpdateVersion !== appVersionInfo.latestMobileVersion),
          );
          if (showAppUpdate && appVersionInfo) {
            return (
              <View style={styles.chatToastBanner}>
                <View style={styles.chatToastTextWrap}>
                  <Text style={styles.chatToastSender} numberOfLines={1}>
                    {formatAppUpdateNotice(appVersionInfo, INSTALLED_APP_VERSION).title}
                  </Text>
                  <Text style={styles.chatToastBody} numberOfLines={1}>
                    {formatAppUpdateNotice(appVersionInfo, INSTALLED_APP_VERSION).body}
                  </Text>
                </View>
                {appVersionInfo.downloadUrl && (
                  <TouchableOpacity
                    onPress={() => {
                      void Linking.openURL(appVersionInfo.downloadUrl!).catch(() => {});
                    }}
                  >
                    <Text style={styles.chatToastAction}>Download</Text>
                  </TouchableOpacity>
                )}
                {!appVersionInfo.updateRequired && (
                  <TouchableOpacity
                    onPress={() =>
                      setDismissedAppUpdateVersion(appVersionInfo.latestMobileVersion)
                    }
                  >
                    <Text style={[styles.chatToastAction, { color: '#a1a1aa' }]}>Later</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          }

          if (chatBanner && !chatOpen) {
            return (
              <TouchableOpacity
                activeOpacity={0.9}
                style={styles.chatToastBanner}
                onPress={() => {
                  setUnreadChatCount(0);
                  setChatBanner(null);
                  handleSelectMapViewMode('chat');
                }}
              >
                <View style={styles.chatToastTextWrap}>
                  <Text style={styles.chatToastSender} numberOfLines={1}>
                    New chat · {chatBanner.senderUsername}
                  </Text>
                  <Text style={styles.chatToastBody} numberOfLines={1}>
                    {chatBanner.content ||
                      (chatBanner.attachments?.length
                        ? `Sent ${chatBanner.attachments.length} attachment${chatBanner.attachments.length === 1 ? '' : 's'}`
                        : '')}
                  </Text>
                </View>
                <Text style={styles.chatToastAction}>Open</Text>
              </TouchableOpacity>
            );
          }

          if (activeMapJob) {
            return (
              <View style={styles.chatToastBanner}>
                <View style={styles.chatToastTextWrap}>
                  <Text style={styles.chatToastSender} numberOfLines={1}>
                    Downloading city map · {activeMapJob.progressPct}%
                  </Text>
                  <Text style={styles.chatToastBody} numberOfLines={1}>
                    {activeMapJob.message ?? activeMapJob.cityName}
                  </Text>
                </View>
              </View>
            );
          }

          if (selectedTrailPoint) {
            const fmtClock = (iso: string | null) => {
              if (!iso) return 'Unknown time';
              const d = new Date(iso);
              return Number.isNaN(d.getTime())
                ? iso
                : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            };
            const timeLabel =
              selectedTrailPoint.firstRecordedAt &&
              selectedTrailPoint.lastRecordedAt &&
              selectedTrailPoint.stayDurationMs >= 60_000
                ? `${fmtClock(selectedTrailPoint.firstRecordedAt)} – ${fmtClock(selectedTrailPoint.lastRecordedAt)}`
                : `Recorded ${fmtClock(selectedTrailPoint.firstRecordedAt)}`;
            const stayText =
              selectedTrailPoint.stayDurationMs > 0
                ? `Stayed ${selectedTrailPoint.durationLabel}`
                : selectedTrailPoint.durationLabel;

            const activityLabel = selectedTrailPoint.activityMode
              ? TRAIL_ACTIVITY_META[selectedTrailPoint.activityMode].label
              : null;

            return (
              <View style={styles.trailPointCard}>
                <View style={styles.chatToastTextWrap}>
                  <Text style={styles.trailPointTitle} numberOfLines={1}>
                    {selectedTrailPoint.matchedPlaceName
                      ? `At ${selectedTrailPoint.matchedPlaceName}${selectedTrailPoint.matchedPlaceIsPrivate ? ' (Private)' : ''}`
                      : `${selectedTrailPoint.username} · ${selectedTrailPoint.isDwell ? 'Stop' : 'Waypoint'}`}
                  </Text>
                  <Text style={styles.trailPointMeta} numberOfLines={1}>
                    {activityLabel ? `${activityLabel} · ` : ''}
                    {timeLabel} · {stayText}
                    {selectedTrailPoint.pingCount > 1 ? ` · ${selectedTrailPoint.pingCount} pings` : ''}
                  </Text>
                </View>
                <TouchableOpacity
                  hitSlop={10}
                  onPress={() => setSelectedTrailPoint(null)}
                >
                  <Text style={styles.trailPointClose}>Dismiss</Text>
                </TouchableOpacity>
              </View>
            );
          }

          if (trailBusy && (drawerMode === 'trails' || activeTrailUserId !== null)) {
            return (
              <View pointerEvents="none" style={styles.loadingPillBanner}>
                <ActivityIndicator size="small" color={ui.ink} />
                <Text style={styles.loadingPillText} numberOfLines={1}>
                  Loading trails &amp; matching roads…
                </Text>
              </View>
            );
          }

          const isHostAdminUser = userProfile?.role === 'HOST_ADMIN';
          const canRequestServerTiles =
            isHostAdminUser ||
            tileDownloadPolicy === 'auto' ||
            (tileDownloadPolicy === 'manual' && !myTileRequestStatus.hasRequested);

          if (
            uncoveredMobileTarget &&
            dismissedUncoveredKey !== uncoveredMobileTarget.key &&
            (canRequestServerTiles ||
              (!isHostAdminUser &&
                tileDownloadPolicy === 'manual' &&
                myTileRequestStatus.status === 'PENDING'))
          ) {
            const isPendingManual =
              !isHostAdminUser &&
              tileDownloadPolicy === 'manual' &&
              myTileRequestStatus.status === 'PENDING';
            return (
              <View style={styles.chatToastBanner}>
                <TouchableOpacity
                  activeOpacity={0.9}
                  disabled={isPendingManual}
                  style={styles.chatToastTextWrap}
                  onPress={() =>
                    void handleRequestServerCityMap(
                      uncoveredMobileTarget.latitude,
                      uncoveredMobileTarget.longitude,
                    )
                  }
                >
                  <Text style={styles.chatToastSender} numberOfLines={1}>
                    {isPendingManual
                      ? 'Tile request awaiting approval'
                      : 'No map behind coordinates'}
                  </Text>
                  <Text style={styles.chatToastBody} numberOfLines={1}>
                    {isPendingManual
                      ? 'A Host Admin will review your tile download request'
                      : !isHostAdminUser && tileDownloadPolicy === 'manual'
                        ? 'Tap to request city tiles (Admin approval · 1 request max)'
                        : 'Tap to download city tiles on server'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setDismissedUncoveredKey(uncoveredMobileTarget.key)}
                >
                  <Text style={styles.chatToastAction}>Dismiss</Text>
                </TouchableOpacity>
              </View>
            );
          }

          return null;
        })()}
      </View>
      )}

      {/* Floating Timelapse Player Bar (above bottom dock, or bottom-docked in Focus Mode) */}
      {drawerMode === 'trails' && mapViewMode !== 'chat' && !mobileTimelapseTimeline.isEmpty && (
        <View
          pointerEvents="box-none"
          style={[
            {
              position: 'absolute',
              left: 12,
              right: 12,
              zIndex: 23,
            },
            timelapseFocusMode ? { bottom: 18 } : { bottom: 64 },
          ]}
        >
          <MobileTimelapseBar
            ui={ui}
            isDark={resolvedMapTheme === 'dark'}
            timeline={mobileTimelapseTimeline}
            currentRealMs={mobileCurrentRealMs}
            virtualMs={timelapseVirtualMs}
            playing={timelapsePlaying}
            speed={timelapseSpeed}
            loop={timelapseLoop}
            compactIdle={timelapseCompactIdle}
            focusMode={timelapseFocusMode}
            canFollow={Boolean(focusedTrip?.userId ?? activeTrailUserId)}
            following={
              Boolean(focusedTrip?.userId ?? activeTrailUserId) &&
              timelapseFollowUserId === (focusedTrip?.userId ?? activeTrailUserId)
            }
            moments={trailsMoments}
            storyMode={storyMode}
            onToggleStoryMode={() => {
              triggeredStoryIdsRef.current.clear();
              storyAutoPausedRef.current = false;
              setStoryMode((v) => !v);
            }}
            onOpenMoment={(snippet) => {
              setTimelapsePlaying(false);
              setActiveVideoModal({ snippet, fromStory: false });
            }}
            onTogglePlay={() => {
              if (mobileTimelapseTimeline.isEmpty) return;
              if (timelapsePlaying) {
                setTimelapsePlaying(false);
                return;
              }
              setTimelapseEngaged(true);
              setTimelapseFocusMode(true);
              if (timelapseVirtualMs >= mobileTimelapseTimeline.virtualDurationMs - 50) {
                triggeredStoryIdsRef.current.clear();
                setTimelapseVirtualMs(0);
                mobileVirtualRef.current = 0;
              }
              setTimelapsePlaying(true);
            }}
            onSeekVirtualMs={(vMs) => {
              setTimelapsePlaying(false);
              setTimelapseEngaged(true);
              setTimelapseVirtualMs(vMs);
            }}
            onCycleSpeed={setTimelapseSpeed}
            onToggleLoop={() => setTimelapseLoop((v) => !v)}
            onToggleCompactIdle={() => setTimelapseCompactIdle((v) => !v)}
            onToggleFollow={() => {
              const targetId = focusedTrip?.userId ?? activeTrailUserId;
              if (!targetId) return;
              setTimelapseFollowUserId((prev) => (prev === targetId ? null : targetId));
            }}
            onFitAll={() => {
              let minLon = Infinity;
              let minLat = Infinity;
              let maxLon = -Infinity;
              let maxLat = -Infinity;
              for (const p of effectiveTrailPoints) {
                if (activeTrailUserId && p.userId !== activeTrailUserId) continue;
                if (p.longitude < minLon) minLon = p.longitude;
                if (p.longitude > maxLon) maxLon = p.longitude;
                if (p.latitude < minLat) minLat = p.latitude;
                if (p.latitude > maxLat) maxLat = p.latitude;
              }
              if (Number.isFinite(minLon)) {
                programmaticCameraMoveUntilRef.current = Date.now() + 800;
                cameraRef.current?.fitBounds([minLon, minLat, maxLon, maxLat], {
                  padding: { top: 80, right: 40, bottom: 260, left: 40 },
                  duration: 550,
                });
              }
            }}
            onExitFocus={() => {
              setTimelapsePlaying(false);
              setTimelapseEngaged(false);
              setTimelapseFocusMode(false);
              setTimelapseFollowUserId(null);
              setTimelapseVirtualMs(mobileTimelapseTimeline.virtualDurationMs);
            }}
          />
        </View>
      )}

      {/* Trip Stop Picking Banner */}
      {pickingTripStop ? (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: insets.top + 68,
            left: 16,
            right: 16,
            alignItems: 'center',
            zIndex: 40,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: mobileTokens.floatingBorder,
              backgroundColor: mobileTokens.floatingBg,
              boxShadow: mobileTokens.isDark
                ? '0 8px 24px rgba(0,0,0,0.45)'
                : '0 8px 24px rgba(9,9,11,0.14)',
            }}
          >
            <Compass size={14} color="#059669" />
            <Text
              style={{
                fontSize: 12,
                fontFamily: APP_FONTS.semibold,
                color: mobileTokens.palette.ink,
              }}
            >
              Tap map to add a trip stop
            </Text>
            <TouchableOpacity
              onPress={() => {
                setPickingTripStop(false);
                setTrailsSubTab('trips');
                setTrailsPanelOpen(true);
                setResumeTripEditorNonce((n) => n + 1);
              }}
              style={{
                backgroundColor: mobileTokens.trackBg,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: APP_FONTS.semibold,
                  color: mobileTokens.palette.ink,
                }}
              >
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Trails Floating Panel Toggle & Overlay (when in Trails mode) */}
      <AnimatedPresence
        visible={!timelapseFocusMode && mapViewMode === 'trails' && !pickingTripStop}
        variant="sheet"
        reducedMotion={mobileTokens.reducedMotion}
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 12,
          right: 12,
          bottom: !mobileTimelapseTimeline.isEmpty ? 176 : 64,
          zIndex: 24,
          alignItems: 'center',
          gap: 8,
        }}
      >
          {trailsPanelOpen ? (
            <FloatingSurface
              tokens={mobileTokens}
              elevated
              style={{
                width: '100%',
                maxHeight:
                  trailsSubTab === 'trips'
                    ? Math.min(460, Math.round(windowHeight * 0.56))
                    : Math.min(340, Math.round(windowHeight * 0.42)),
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: mobileTokens.divider,
                  gap: 8,
                }}
              >
                <SegmentedControl
                  tokens={mobileTokens}
                  compact
                  options={[
                    { value: 'trails', label: 'Trails' },
                    { value: 'trips', label: 'Trips' },
                  ]}
                  value={trailsSubTab}
                  onChange={setTrailsSubTab}
                />
                <TouchableOpacity
                  onPress={() => setTrailsPanelOpen(false)}
                  accessibilityLabel="Collapse trails panel"
                  style={{ padding: 4 }}
                >
                  <X size={15} color={mobileTokens.palette.errorText} />
                </TouchableOpacity>
              </View>
              <ScrollView
                style={{
                  maxHeight:
                    trailsSubTab === 'trips'
                      ? Math.min(404, Math.round(windowHeight * 0.49))
                      : Math.min(286, Math.round(windowHeight * 0.35)),
                }}
                contentContainerStyle={{ padding: 12 }}
                keyboardShouldPersistTaps="handled"
              >
                {trailsSubTab === 'trips' && activeGroup ? (
                  <MobileTripsPanel
                    tokens={mobileTokens}
                    serverUrl={serverUrl}
                    accessToken={accessToken}
                    authedFetch={authedFetch}
                    groupId={activeGroup.id}
                    currentUserId={myUserId ?? ''}
                    myGroupRole={activeGroup.myRole ?? 'MEMBER'}
                    mySystemRole={userProfile?.role ?? 'USER'}
                    places={places}
                    moments={trailsMoments.length > 0 ? trailsMoments : locationVideos}
                    initialPlace={planTripSeedPlace}
                    onClearInitialPlace={() => setPlanTripSeedPlace(null)}
                    pickedStopCoords={pickedTripStopCoords}
                    resumeEditorNonce={resumeTripEditorNonce}
                    onStartPickStop={() => setPickingTripStop(true)}
                    onClearPickedStop={() => setPickedTripStopCoords(null)}
                    onReplayTrip={(trip) => {
                      setActiveReplayTrip(trip);
                      setFocusedTrip(null);
                      const startDay = trip.startAt.slice(0, 10);
                      const endDay = trip.endAt.slice(0, 10);
                      const nextRange: MobileTrailsTimeRange = {
                        preset: 'custom',
                        customMode: startDay === endDay ? 'day' : 'range',
                        customDay: startDay,
                        customFrom: startDay,
                        customTo: endDay,
                      };
                      setTrailTimeRange(nextRange);
                      setTrailsSubTab('trails');
                      if (!trip.pinnedTrailSnapshot || trip.pinnedTrailSnapshot.length === 0) {
                        void fetchGroupTrails(nextRange, activeTrailUserId, { fitOnLoad: true });
                      } else {
                        const pts = trip.pinnedTrailSnapshot;
                        let minLon = Infinity;
                        let minLat = Infinity;
                        let maxLon = -Infinity;
                        let maxLat = -Infinity;
                        for (const pt of pts) {
                          if (pt.longitude < minLon) minLon = pt.longitude;
                          if (pt.longitude > maxLon) maxLon = pt.longitude;
                          if (pt.latitude < minLat) minLat = pt.latitude;
                          if (pt.latitude > maxLat) maxLat = pt.latitude;
                        }
                        if (Number.isFinite(minLon)) {
                          programmaticCameraMoveUntilRef.current = Date.now() + 800;
                          cameraRef.current?.fitBounds([minLon, minLat, maxLon, maxLat], {
                            padding: { top: 80, right: 40, bottom: 260, left: 40 },
                            duration: 550,
                          });
                        }
                      }
                    }}
                    onOpenAttachmentImage={(att) =>
                      setLightboxAttachment({
                        id: att.id,
                        messageId: null,
                        groupId: activeGroup.id,
                        uploaderId: myUserId ?? '',
                        kind: 'image',
                        originalFilename: att.originalFilename,
                        mimeType: 'image/jpeg',
                        byteSize: 0,
                        sha256: '',
                        createdAt: new Date().toISOString(),
                      })
                    }
                    onOpenMoment={(snippet) =>
                      setActiveVideoModal({ snippet, fromStory: false })
                    }
                    onOpenChatVideo={(asset) => {
                      if (!asset.chatAttachmentId) return;
                      setActiveVideoModal({
                        snippet: {
                          id: asset.chatAttachmentId,
                          userId: asset.addedBy ?? myUserId ?? '',
                          username: asset.addedByUsername ?? 'Member',
                          latitude: 0,
                          longitude: 0,
                          placeId: null,
                          placeName: null,
                          locationLabel: asset.originalFilename ?? 'Trip video',
                          caption: asset.originalFilename ?? null,
                          mimeType: asset.mimeType ?? 'video/mp4',
                          byteSize: asset.byteSize,
                          durationMs: asset.durationMs ?? 0,
                          recordedAt: asset.recordedAt ?? asset.createdAt,
                          createdAt: asset.createdAt,
                          groupIds: [activeGroup.id],
                          isFuzzed: false,
                        },
                        fromStory: false,
                      });
                    }}
                  />
                ) : (
                <>
                  {activeReplayTrip ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginBottom: 10,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 9,
                        borderWidth: 1,
                        borderColor: mobileTokens.isDark
                          ? 'rgba(14, 165, 233, 0.35)'
                          : '#bae6fd',
                        backgroundColor: mobileTokens.isDark
                          ? 'rgba(12, 74, 110, 0.5)'
                          : '#f0f9ff',
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          flex: 1,
                          fontSize: 11,
                          fontFamily: APP_FONTS.semibold,
                          color: mobileTokens.isDark ? '#bae6fd' : '#0c4a6e',
                        }}
                      >
                        Replaying {activeReplayTrip.title}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setActiveReplayTrip(null)}
                        style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontFamily: APP_FONTS.bold,
                            color: mobileTokens.isDark ? '#7dd3fc' : '#0369a1',
                          }}
                        >
                          Exit
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                <MobileTrailsTabContent
                  ui={ui}
                  isDark={resolvedMapTheme === 'dark'}
                  members={trailMemberOptions}
                  selectedMemberFilterId={activeTrailUserId}
                  onChangeMemberFilterId={(uid) => {
                    setActiveTrailUserId(uid);
                    setFocusedTrip(null);
                    setTimelapseFollowUserId(null);
                    void fetchGroupTrails(trailTimeRange, uid, { fitOnLoad: true });
                  }}
                  timeRange={trailTimeRange}
                  onChangeTimeRange={(nextRange) => {
                    setTrailTimeRange(nextRange);
                    setFocusedTrip(null);
                    setActiveReplayTrip(null);
                    void fetchGroupTrails(nextRange, activeTrailUserId, { fitOnLoad: false });
                  }}
                  trailDisplayMode={trailDisplayMode}
                  onChangeTrailDisplayMode={(mode) => {
                    setTrailDisplayMode(mode);
                    setSelectedTrailPoint(null);
                  }}
                  colorTrailsByActivity={colorTrailsByActivity}
                  onToggleColorByActivity={() => setColorTrailsByActivity((prev) => !prev)}
                  trips={mobileTrailTrips}
                  sortBy={trailSortBy}
                  onChangeSortBy={setTrailSortBy}
                  includeStays={trailIncludeStays}
                  onToggleIncludeStays={() => setTrailIncludeStays((v) => !v)}
                  focusedTrip={focusedTrip}
                  onSelectTrip={(trip) => {
                    setFocusedTrip(trip);
                    if (trip) {
                      const [minLon, minLat, maxLon, maxLat] = trip.bounds;
                      programmaticCameraMoveUntilRef.current = Date.now() + 800;
                      if (
                        Math.abs(maxLon - minLon) < 0.0005 &&
                        Math.abs(maxLat - minLat) < 0.0005
                      ) {
                        cameraRef.current?.flyTo({
                          center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2],
                          zoom: 14.5,
                          duration: 550,
                        });
                      } else {
                        cameraRef.current?.fitBounds([minLon, minLat, maxLon, maxLat], {
                          padding: { top: 80, right: 40, bottom: 260, left: 40 },
                          duration: 550,
                        });
                      }
                    }
                  }}
                  meta={trailsMeta}
                  busy={trailBusy}
                  message={trailMessage}
                  activityColors={activityColors}
                  onOpenCustomizeColors={() => {
                    setCustomizeTab('map');
                    setCustomizeModalOpen(true);
                  }}
                />
                </>
                )}
              </ScrollView>
            </FloatingSurface>
          ) : (
            <TouchableOpacity
              activeOpacity={0.88}
              onPress={() => {
                setGroupPopoverOpen(false);
                setMenuOpen(false);
                setMobileControlsOpen(false);
                setInspectorOpen(false);
                setTrailsPanelOpen(true);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: mobileTokens.floatingBorder,
                backgroundColor: mobileTokens.floatingBg,
                boxShadow: mobileTokens.isDark
                  ? '0 8px 24px rgba(0,0,0,0.4)'
                  : '0 8px 24px rgba(9,9,11,0.14)',
              }}
            >
              <RouteIcon size={13} color={mobileTokens.palette.ink} />
              <Text
                style={{
                  fontSize: 12,
                  fontFamily: APP_FONTS.semibold,
                  color: mobileTokens.palette.ink,
                }}
              >
                {activeReplayTrip ? `Replaying ${activeReplayTrip.title}` : 'Trails & Trips'}
              </Text>
            </TouchableOpacity>
          )}
      </AnimatedPresence>

      {/* Cluster Card Strip, View All Overflow, and Auto-Dismissing Back Breadcrumb */}
      {!timelapseFocusMode && mapViewMode !== 'chat' && !inspectorOpen && (
        <MobileClusterOverlay
          tokens={mobileTokens}
          openCluster={openCluster}
          openClusterHeading={
            openCluster ? (clusterLabelMap.get(openCluster.clusterId)?.heading ?? null) : null
          }
          itemMetaMap={clusterItemMetaMap}
          cameraHistory={cameraHistory}
          bottomOffset={64}
          onBackCamera={handleBackCamera}
          onDismissBackBreadcrumb={handleDismissBackBreadcrumb}
          onSelectItem={handleSelectClusterItem}
          onCloseCluster={() => setOpenClusterId(null)}
        />
      )}

      {/* Floating Tabbed Inspector (People | Places | Alerts) */}
      {!timelapseFocusMode && mapViewMode !== 'chat' && (
        <GroupInspectorSheet
          tokens={mobileTokens}
          open={inspectorOpen}
          activeTab={inspectorTab}
          groupName={activeGroup?.name ?? 'Inspector'}
          pendingRequestCount={pendingIncomingRequestCount}
          bottomOffset={64}
          maxHeight={Math.min(480, Math.round(windowHeight * 0.62))}
          onChangeTab={(nextTab) => {
            setInspectorTab(nextTab);
            if (nextTab === 'places') setDrawerMode('places');
            else if (nextTab === 'people') setDrawerMode('people');
          }}
          onClose={() => setInspectorOpen(false)}
        >
          {inspectorTab === 'requests' ? (
            <InspectorRequestsTab
              tokens={mobileTokens}
              myUserId={myUserId ?? null}
              requests={locationRequests}
              locations={locations}
              placeTransitions={placeTransitions}
              loading={requestsLoading}
              busyRequestId={requestActionBusyId}
              sendingTargetId={sendingRequestTargetId}
              onRespond={(reqId, action, dur) =>
                void handleRespondLocationRequest(reqId, action, dur)
              }
              onCreateRequest={(targetId) => void handleCreateLocationRequest(targetId)}
            />
          ) : (
            <ScrollView
              style={{ maxHeight: Math.min(360, Math.round(windowHeight * 0.46)) }}
              contentContainerStyle={styles.drawerBodyContent}
              keyboardShouldPersistTaps="handled"
            >
              {inspectorTab === 'people' ? (
                <View style={{ gap: 10 }}>
                  {locations.length > 0 && (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.memberStrip}
                    >
                      {locations.map((loc) => {
                        const chipAvatar = isSafeAvatarUrl(loc.avatarUrl) ? loc.avatarUrl : null;
                        const isSelected = selectedMemberId === loc.userId;
                        return (
                          <TouchableOpacity
                            key={loc.userId}
                            activeOpacity={0.85}
                            onPress={() => handleSelectMember(loc)}
                            style={[styles.memberChip, isSelected && styles.memberChipSelected]}
                          >
                            {chipAvatar ? (
                              <Image source={{ uri: chipAvatar }} style={styles.memberChipAvatar} />
                            ) : (
                              <View
                                style={[
                                  styles.memberChipDot,
                                  loc.isFuzzed ? styles.dotFuzzed : styles.dotExact,
                                ]}
                              />
                            )}
                            <Text
                              style={[
                                styles.memberChipText,
                                isSelected && styles.memberChipTextSelected,
                              ]}
                            >
                              {loc.username}
                              {loc.isFuzzed ? ' ~1km' : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}
                  {selectedMember ? (
                <View style={styles.memberDetailCard}>
                  <View style={styles.memberDetailHeader}>
                    <View style={styles.memberDetailIdentity}>
                      <Text style={styles.memberDetailName}>{selectedMember.username}</Text>
                      <View
                        style={[
                          styles.privacyStatusPill,
                          selectedMember.privacyMode === 'FUZZED' && styles.privacyStatusFuzzed,
                        ]}
                      >
                        <Text style={styles.privacyStatusText}>
                          {selectedMember.privacyMode}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedMemberId(null);
                        setActiveTrailUserId(null);
                        setMemberTrailPoints([]);
                      }}
                    >
                      <Text style={styles.closeMiniText}>Clear</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.detailMetaRow}>
                    <Text style={styles.detailMetaLabel}>Last near at</Text>
                    <Text style={styles.detailMetaValue}>
                      {describeLastNearPlace({
                        userId: selectedMember.userId,
                        latitude: selectedMember.latitude,
                        longitude: selectedMember.longitude,
                        isFuzzed: selectedMember.isFuzzed,
                        places,
                        transitions: placeTransitions,
                        nowMs: presenceNowMs,
                      })}
                    </Text>
                  </View>

                  <View style={styles.detailMetaRow}>
                    <Text style={styles.detailMetaLabel}>Status</Text>
                    <Text style={styles.detailMetaValue}>
                      {describeMemberStatus({
                        latitude: selectedMember.latitude,
                        longitude: selectedMember.longitude,
                        recordedAt: selectedMember.recordedAt,
                        lastHeartbeatAt: selectedMember.lastHeartbeatAt,
                        trackingState: selectedMember.trackingState,
                        isFuzzed: selectedMember.isFuzzed,
                        places,
                        nowMs: presenceNowMs,
                      }).detailText}
                      {typeof selectedMember.speed === 'number' && selectedMember.speed > 0.5
                        ? ` · ${(selectedMember.speed * 3.6).toFixed(0)} km/h`
                        : ''}
                      {typeof selectedMember.batteryLevel === 'number'
                        ? ` · ${selectedMember.batteryLevel}% batt`
                        : ''}
                    </Text>
                  </View>

                  <View style={styles.detailMetaRow}>
                    <Text style={styles.detailMetaLabel}>Coordinates</Text>
                    <Text style={styles.detailMetaMono}>
                      {selectedMember.latitude.toFixed(5)}, {selectedMember.longitude.toFixed(5)}
                      {selectedMember.isFuzzed ? ' (~1 km)' : ''}
                    </Text>
                  </View>

                  <View style={styles.detailActionRow}>
                    <TouchableOpacity
                      style={[
                        styles.detailTrailBtn,
                        activeTrailUserId === selectedMember.userId && styles.detailTrailBtnActive,
                      ]}
                      disabled={trailBusy}
                      onPress={() => void handleToggleMemberTrail(selectedMember)}
                    >
                      {trailBusy && activeTrailUserId === selectedMember.userId ? (
                        <ActivityIndicator
                          size="small"
                          color={activeTrailUserId === selectedMember.userId ? ui.ctaText : ui.ink}
                        />
                      ) : null}
                      <Text
                        style={[
                          styles.detailTrailBtnText,
                          activeTrailUserId === selectedMember.userId &&
                            styles.detailTrailBtnTextActive,
                        ]}
                      >
                        {activeTrailUserId === selectedMember.userId
                          ? compactedTrail
                            ? `Hide Trail (${compactedTrail.stops.length} stops)`
                            : 'Hide Trail'
                          : 'View Trail (24h)'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.detailFocusBtn}
                      onPress={() =>
                        cameraRef.current?.flyTo({
                          center: [selectedMember.longitude, selectedMember.latitude],
                          zoom: 15.5,
                          duration: 500,
                        })
                      }
                    >
                      <Text style={styles.detailFocusBtnText}>Center</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.openMapsBtn}
                      onPress={() => void handleOpenInDefaultMaps(selectedMember)}
                    >
                      <Text style={styles.openMapsBtnText}>Maps</Text>
                    </TouchableOpacity>
                  </View>

                  {activeTrailUserId === selectedMember.userId &&
                    memberTrailPoints.length > 0 &&
                    !selectedMember.isFuzzed && (
                      <View style={{ gap: 6 }}>
                        <View style={styles.trailModePillRow}>
                          {(['roads', 'raw'] as const).map((mode) => (
                            <TouchableOpacity
                              key={mode}
                              style={[
                                styles.trailModePill,
                                trailDisplayMode === mode && styles.trailModePillActive,
                              ]}
                              onPress={() => {
                                setTrailDisplayMode(mode);
                                setSelectedTrailPoint(null);
                              }}
                            >
                              <Text
                                style={[
                                  styles.trailModePillText,
                                  trailDisplayMode === mode && styles.trailModePillTextActive,
                                ]}
                              >
                                {mode === 'roads' ? 'Clean' : 'Raw'}
                              </Text>
                            </TouchableOpacity>
                          ))}
                          <TouchableOpacity
                            style={[
                              styles.trailModePill,
                              colorTrailsByActivity && styles.trailModePillActive,
                            ]}
                            onPress={() => setColorTrailsByActivity((prev) => !prev)}
                          >
                            <Text
                              style={[
                                styles.trailModePillText,
                                colorTrailsByActivity && styles.trailModePillTextActive,
                              ]}
                            >
                              Activity
                            </Text>
                          </TouchableOpacity>
                        </View>
                        {colorTrailsByActivity && (
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {(
                              ['walking', 'running', 'cycling', 'transit', 'driving', 'stationary'] as const
                            ).map((modeKey) => (
                              <View
                                key={modeKey}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                              >
                                <View
                                  style={{
                                    width: 7,
                                    height: 7,
                                    borderRadius: 4,
                                    backgroundColor: activityColors[modeKey],
                                  }}
                                />
                                <Text style={styles.settingsHint}>
                                  {TRAIL_ACTIVITY_META[modeKey].shortLabel}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    )}

                  {trailMessage && <Text style={styles.settingsHint}>{trailMessage}</Text>}
                </View>
              ) : locationsLoading && locations.length === 0 ? (
                <View style={styles.emptyDrawerBox}>
                  <View style={styles.loadingDrawerRow}>
                    <ActivityIndicator size="small" color={ui.ink} />
                    <Text style={styles.settingsHint}>Loading group members &amp; pins…</Text>
                  </View>
                </View>
              ) : null}
              </View>
            ) : (
              <View style={styles.placesSection}>
                <View style={styles.placesHeaderRow}>
                  <Text style={styles.settingsSectionTitle}>Saved Places</Text>
                  <TouchableOpacity
                    style={styles.addPlacePill}
                    onPress={() => {
                      setPlaceFormOpen((prev) => !prev);
                      setPlaceError(null);
                      setPlaceSuccess(null);
                    }}
                  >
                    <Text style={styles.addPlacePillText}>
                      {placeFormOpen ? 'Close Form' : '+ New Place'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {placeFormOpen && (
                  <View style={styles.placeFormCard}>
                    <Text style={styles.fieldLabel}>Visibility / Share With</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.scopeChipRow}
                    >
                      <TouchableOpacity
                        style={[
                          styles.scopeChip,
                          placeScopeGroupId === 'private' && styles.scopeChipActive,
                        ]}
                        onPress={() => setPlaceScopeGroupId('private')}
                      >
                        <Text
                          style={[
                            styles.scopeChipText,
                            placeScopeGroupId === 'private' && styles.scopeChipTextActive,
                          ]}
                        >
                          Private (Only Me)
                        </Text>
                      </TouchableOpacity>
                      {adminGroups.map((g) => (
                        <TouchableOpacity
                          key={g.id}
                          style={[
                            styles.scopeChip,
                            placeScopeGroupId === g.id && styles.scopeChipActive,
                          ]}
                          onPress={() => setPlaceScopeGroupId(g.id)}
                        >
                          <Text
                            style={[
                              styles.scopeChipText,
                              placeScopeGroupId === g.id && styles.scopeChipTextActive,
                            ]}
                          >
                            Share: {g.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>

                    <Text style={styles.fieldLabel}>Place Name</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={placeName}
                      onChangeText={setPlaceName}
                      placeholder="Home, School, Office..."
                      placeholderTextColor={ui.placeholder}
                    />

                    <Text style={styles.fieldLabel}>Radius</Text>
                    <View style={styles.radiusRow}>
                      {PLACE_RADIUS_PRESETS.map((r) => (
                        <TouchableOpacity
                          key={r}
                          style={[styles.radiusChip, placeRadius === r && styles.radiusChipActive]}
                          onPress={() => setPlaceRadius(r)}
                        >
                          <Text
                            style={[
                              styles.radiusChipText,
                              placeRadius === r && styles.radiusChipTextActive,
                            ]}
                          >
                            {r >= 1000 ? `${r / 1000} km` : `${r} m`}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <Text style={styles.fieldLabel}>Location Center</Text>
                    <View style={styles.coordBtnRow}>
                      <TouchableOpacity
                        style={styles.coordActionBtn}
                        onPress={() => {
                          setPickingPlaceCoords(true);
                          snapDrawer('peek');
                        }}
                      >
                        <Text style={styles.coordActionText}>Pick on Map</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.coordActionBtn}
                        onPress={() => void handleUseGpsForPlace()}
                      >
                        <Text style={styles.coordActionText}>Use My GPS</Text>
                      </TouchableOpacity>
                    </View>

                    {placeDraftCoord && (
                      <Text style={styles.detailMetaMono}>
                        Pin: {placeDraftCoord.latitude.toFixed(5)},{' '}
                        {placeDraftCoord.longitude.toFixed(5)}
                      </Text>
                    )}

                    {placeError && <Text style={styles.errorText}>{placeError}</Text>}
                    {placeSuccess && <Text style={styles.successText}>{placeSuccess}</Text>}

                    <TouchableOpacity
                      style={[styles.primaryBlackBtn, placeBusy && styles.btnBusy]}
                      disabled={placeBusy}
                      onPress={() => void handleCreatePlace()}
                    >
                      {placeBusy && <ActivityIndicator size="small" color={ui.ctaText} />}
                      <Text style={styles.primaryBlackText}>
                        {placeBusy ? 'Saving Place...' : 'Save Place'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {!placeFormOpen && placeSuccess && (
                  <Text style={styles.successText}>{placeSuccess}</Text>
                )}
                {!placeFormOpen && placeError && <Text style={styles.errorText}>{placeError}</Text>}

                {placesLoading && places.length === 0 ? (
                  <View style={styles.loadingDrawerRow}>
                    <ActivityIndicator size="small" color={ui.ink} />
                    <Text style={styles.settingsHint}>Loading saved places…</Text>
                  </View>
                ) : places.length === 0 ? (
                  <Text style={styles.settingsHint}>
                    No saved places yet. Tap "+ New Place" to add a private spot or share one with a
                    group.
                  </Text>
                ) : (
                  places.map((p) => {
                    const canDelete = p.isPrivate
                      ? p.createdBy === myUserId
                      : activeGroup?.myRole === 'ADMIN';
                    return (
                      <View
                        key={p.id}
                        style={[
                          styles.placeListItem,
                          selectedPlaceId === p.id && styles.placeListItemActive,
                        ]}
                      >
                        <TouchableOpacity
                          style={styles.flexOne}
                          onPress={() => {
                            setSelectedPlaceId(p.id);
                            cameraRef.current?.flyTo({
                              center: [p.longitude, p.latitude],
                              zoom: 15,
                              duration: 550,
                            });
                          }}
                        >
                          <View style={styles.placeTitleRow}>
                            <Text style={styles.settingsSectionTitle} numberOfLines={1}>
                              {p.name}
                            </Text>
                            <View
                              style={[
                                styles.placeScopeTag,
                                p.isPrivate ? styles.placeTagPrivate : styles.placeTagShared,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.placeScopeTagText,
                                  p.isPrivate
                                    ? styles.placeTagTextPrivate
                                    : styles.placeTagTextShared,
                                ]}
                              >
                                {p.isPrivate
                                  ? 'Private'
                                  : p.groupName ?? activeGroup?.name ?? 'Group'}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.detailMetaMono}>
                            {p.latitude.toFixed(4)}, {p.longitude.toFixed(4)} ·{' '}
                            {Math.round(p.radiusMeters)}m
                          </Text>
                        </TouchableOpacity>

                        {activeGroup?.myRole !== 'SPECTATOR' && (
                          <TouchableOpacity
                            style={[styles.shareOpenBtn, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}
                            onPress={() => {
                              setInspectorOpen(false);
                              setPlanTripSeedPlace(p);
                              setTrailsSubTab('trips');
                              setDrawerMode('trails');
                              setMapViewMode('trails');
                              lastNonChatModeRef.current = 'trails';
                              setTrailsPanelOpen(true);
                            }}
                          >
                            <Compass size={11} color={ui.ink} />
                            <Text style={styles.shareOpenBtnText}>Plan Trip</Text>
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={styles.shareOpenBtn}
                          onPress={() =>
                            void handleOpenCoordsInDefaultMaps(p.latitude, p.longitude, p.name)
                          }
                        >
                          <Text style={styles.shareOpenBtnText}>Maps</Text>
                        </TouchableOpacity>

                        {canDelete && (
                          <TouchableOpacity
                            style={styles.placeDeleteBtn}
                            disabled={deletingPlaceId === p.id}
                            onPress={() => void handleDeletePlace(p.id)}
                          >
                            {deletingPlaceId === p.id ? (
                              <ActivityIndicator size="small" color={ui.errorText} />
                            ) : (
                              <Text style={styles.placeDeleteText}>Remove</Text>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            )}
          </ScrollView>
        )}
        </GroupInspectorSheet>
      )}

      {/* Messenger-Style Full-Focus Group Chat (exact web copy) */}
      <AnimatedPresence
        visible={mapViewMode === 'chat'}
        variant="float-up"
        reducedMotion={mobileTokens.reducedMotion}
        enterDurationMs={175}
        exitDurationMs={125}
        pointerEvents={mapViewMode === 'chat' ? 'auto' : 'none'}
        style={[StyleSheet.absoluteFill, { zIndex: 22 }]}
      >
        <MobileMessengerFocusView
          tokens={mobileTokens}
          topInset={Math.max(insets.top + 4, 12)}
          bottomDockAllowance={0}
          groups={groups}
          activeGroup={activeGroup}
          visibleMemberCount={locations.length}
          mediaCount={mediaAttachmentCount}
          chatFilter={chatFilter}
          onChangeChatFilter={setChatFilter}
          onSelectGroup={(groupId) => {
            setActiveGroupId(groupId);
            void saveStoredConfig({ activeGroupId: groupId });
          }}
          onCreateGroup={handleCreateGroup}
          onOpenJoinQr={() => openJoinQrModal(false)}
          onOpenShareVideo={() => setShareVideoModalOpen(true)}
          onBackToMap={() => setMapViewMode(lastNonChatModeRef.current)}
        >
          {renderSharedChatStreamAndComposer(false, 0)}
        </MobileMessengerFocusView>
      </AnimatedPresence>

      {/* Bottom Chrome: [Bottom-Left Controls] [Bottom-Center Mode Dock] [Bottom-Right Inspector Toggle] */}
      {!timelapseFocusMode && (
        <>
          {/* Bottom-Left: 40×40 Controls + Progressive-Disclosure Popover (< sm exact web copy) */}
          {mapViewMode !== 'chat' && (
            <View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                left: 12,
                bottom: 12,
                zIndex: 28,
              }}
            >
              <MapControlsPopover
                tokens={mobileTokens}
                open={mobileControlsOpen}
                view={mobileControlsView}
                tracking={tracking}
                hasSelfLocation={Boolean(selfCoord)}
                pingBusy={syncingBusy}
                queuedCount={queuedCount}
                statusHint={hubStatusMsg}
                mapBearing={mapBearing}
                showTerminator={showTerminator}
                labelLanguage={labelLanguage}
                mapThemePreference={mapThemePreference}
                resolvedMapTheme={resolvedMapTheme}
                username={userProfile?.username ?? ''}
                avatarUrl={selfAvatarUrl}
                onToggleOpen={() => {
                  setGroupPopoverOpen(false);
                  setMenuOpen(false);
                  setInspectorOpen(false);
                  setTrailsPanelOpen(false);
                  setOpenClusterId(null);
                  setMobileControlsOpen((v) => {
                    const next = !v;
                    if (!next) setMobileControlsView('main');
                    return next;
                  });
                }}
                onChangeView={setMobileControlsView}
                onToggleGps={() => void handleToggleTracking()}
                onCenterSelf={() => {
                  if (selfCoord) {
                    cameraRef.current?.flyTo({
                      center: selfCoord,
                      zoom: Math.max(cameraViewRef.current.zoom, 15.5),
                      duration: 500,
                    });
                  }
                  setMobileControlsOpen(false);
                }}
                onSendPing={() => void handlePinLocationPress()}
                onZoomStep={handleZoomStep}
                onResetNorth={handleResetNorth}
                onToggleTerminator={() => {
                  const next = !showTerminator;
                  setShowTerminator(next);
                  void saveShowTerminatorPreference(next).catch(() => {});
                }}
                onChangeLabelLanguage={setLabelLanguage}
                onChangeMapTheme={(pref) => {
                  setMapThemePreference(pref);
                  onThemePreferenceChange?.(pref);
                  void saveMapThemePreference(pref).catch(() => {});
                }}
                onOpenInterfaceTheme={() => {
                  setMobileControlsOpen(false);
                  setMobileControlsView('main');
                  setCustomizeTab('interface');
                  setCustomizeModalOpen(true);
                }}
                onOpenMapColors={() => {
                  setMobileControlsOpen(false);
                  setMobileControlsView('main');
                  setCustomizeTab('map');
                  setCustomizeModalOpen(true);
                }}
                onOpenAccount={() => {
                  setMobileControlsOpen(false);
                  setMobileControlsView('main');
                  openAccountModal();
                }}
              />
            </View>
          )}

          {/* Bottom-Center: Floating Map View Mode Switcher (Live | Trails | Places | Chat | Fit All) */}
          {mapViewMode !== 'chat' && (
            <View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 12,
                zIndex: 27,
                alignItems: 'center',
              }}
            >
              <BottomModeDock
                tokens={mobileTokens}
                mode={mapViewMode}
                unreadChatCount={unreadChatCount}
                showFitAll={locations.length > 0 || Boolean(selfCoord)}
                onSelectMode={handleSelectMapViewMode}
                onFitAll={() => {
                  setSelectedMemberId(null);
                  setSelectedPlaceId(null);
                  setOpenClusterId(null);
                  if (mapViewMode === 'places') {
                    setMapViewMode('live');
                    lastNonChatModeRef.current = 'live';
                    setDrawerMode('people');
                  }
                  handleFitAllMembers();
                }}
              />
            </View>
          )}

          {/* Bottom-Right: Record Moment stacked cleanly above 40×40 Inspector Panel Toggle */}
          {mapViewMode !== 'chat' && (
            <View
              pointerEvents="box-none"
              style={{
                position: 'absolute',
                right: 12,
                bottom: 12,
                zIndex: 28,
                alignItems: 'center',
                gap: 8,
              }}
            >
              {activeGroup &&
                activeGroup.myRole !== 'SPECTATOR' &&
                !inspectorOpen &&
                !trailsPanelOpen && (
                  <FloatingIconButton
                    testID="mobile-record-moment-btn"
                    tokens={mobileTokens}
                    badgeCount={queuedMomentCount}
                    accessibilityLabel="Record photo or video moment"
                    onPress={() => {
                      closeAllFloatingOverlays();
                      setShareVideoModalOpen(true);
                    }}
                    icon={
                      <CameraIcon
                        size={17}
                        color={mobileTokens.palette.ink}
                        strokeWidth={2.1}
                      />
                    }
                  />
                )}
              <FloatingIconButton
                testID="mobile-inspector-trigger"
                tokens={mobileTokens}
                active={inspectorOpen}
                badgeCount={pendingIncomingRequestCount}
                accessibilityLabel="Toggle group inspector panel"
                onPress={() => {
                  setGroupPopoverOpen(false);
                  setMenuOpen(false);
                  setMobileControlsOpen(false);
                  setMobileControlsView('main');
                  setTrailsPanelOpen(false);
                  setOpenClusterId(null);
                  setInspectorOpen((v) => !v);
                }}
                icon={
                  <PanelRight
                    size={16}
                    color={inspectorOpen ? mobileTokens.activeFg : mobileTokens.palette.ink}
                    strokeWidth={2.1}
                  />
                }
              />
            </View>
          )}
        </>
      )}

      {/* Location Permission Recommendation Prompt */}
      <Modal
        visible={locationPromptOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setLocationPromptOpen(false)}
      >
        <View pointerEvents="box-none" style={styles.flexOne}>
          <View style={[styles.sheetBackdrop, { marginBottom: insets.bottom }]}>
            <View style={[styles.sheetCard, { paddingBottom: 22 }]}>
              <View style={styles.sheetHeaderRow}>
                <Text style={styles.modalTitle}>Location Access</Text>
                <TouchableOpacity
                  style={styles.closePill}
                  onPress={() => setLocationPromptOpen(false)}
                >
                  <Text style={styles.closeText}>Later</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.locationPromptBody}>
                We recommend choosing <Text style={styles.boldText}>Allow all the time</Text> so
                the server can keep your group updated even when the app runs in the background. You
                can also test with one-time / while-using access instead.
              </Text>

              {locationPromptMsg && <Text style={styles.errorText}>{locationPromptMsg}</Text>}

              <TouchableOpacity
                style={[styles.primaryBlackBtn, locationPromptBusy && styles.btnBusy]}
                disabled={Boolean(locationPromptBusy)}
                onPress={() => void handleGrantAlwaysLocation()}
              >
                {locationPromptBusy === 'always' && (
                  <ActivityIndicator size="small" color={ui.ctaText} />
                )}
                <Text style={styles.primaryBlackText}>
                  Allow All the Time (Recommended)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.outlineBlackBtn, locationPromptBusy && styles.btnBusy]}
                disabled={Boolean(locationPromptBusy)}
                onPress={() => void handleGrantOneTimeLocation()}
              >
                {locationPromptBusy === 'once' && (
                  <ActivityIndicator size="small" color={ui.ink} />
                )}
                <Text style={styles.outlineBlackText}>
                  Allow Once / While Using (Test)
                </Text>
              </TouchableOpacity>

              {permissionInfo && !permissionInfo.canAskAgain && (
                <TouchableOpacity
                  style={styles.settingsLinkBtn}
                  onPress={() => void Linking.openSettings()}
                >
                  <Text style={styles.removePhotoText}>Open Phone Location Settings</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Account Settings Modal (with 1:1 Disk Photo Picker + Wheel ColorPickerSheet) */}
      <Modal
        visible={accountOpen}
        animationType="slide"
        onRequestClose={() => setAccountOpen(false)}
      >
        <View pointerEvents="box-none" style={styles.flexOne}>
          <View
            style={[
              styles.modalWrap,
              { paddingTop: Math.max(insets.top + 8, 48), marginBottom: insets.bottom },
            ]}
          >
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Account & Appearance</Text>
                <Text style={styles.modalSubtitle}>Profile photo, colors, email & password</Text>
              </View>
              <TouchableOpacity style={styles.closePill} onPress={() => setAccountOpen(false)}>
                <Text style={styles.closeText}>Done</Text>
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={[styles.settingsScroll, { paddingBottom: 24 }]}>
              <View style={styles.settingsCard}>
                <View style={styles.avatarPreviewRow}>
                  <View style={styles.settingsAvatarCircle}>
                    {isSafeAvatarUrl(editAvatarUrl.trim()) ? (
                      <Image
                        source={{ uri: editAvatarUrl.trim() }}
                        style={styles.settingsAvatarImg}
                      />
                    ) : (
                      <Text style={styles.settingsAvatarInitial}>
                        {(editUsername || userProfile?.username || 'U').slice(0, 1).toUpperCase()}
                      </Text>
                    )}
                  </View>
                  <View style={styles.avatarMeta}>
                    <Text style={styles.settingsSectionTitle}>Profile Photo</Text>
                    <Text style={styles.settingsHint}>
                      Attach from device (cropped 1:1) or paste a link.
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => void handlePickSquareAvatar()}
                      >
                        <Text style={styles.removePhotoText}>Choose Photo (1:1)</Text>
                      </TouchableOpacity>
                      {Boolean(editAvatarUrl.trim()) && (
                        <TouchableOpacity
                          style={styles.removePhotoBtn}
                          onPress={() => setEditAvatarUrl('')}
                        >
                          <Text style={styles.removePhotoText}>Remove</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                </View>

                <Text style={styles.fieldLabel}>Photo URL</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={editAvatarUrl}
                  onChangeText={setEditAvatarUrl}
                  autoCapitalize="none"
                  placeholder="https://example.com/photo.jpg"
                  placeholderTextColor={ui.placeholder}
                />

                <Text style={styles.fieldLabel}>Display Name</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={editUsername}
                  onChangeText={setEditUsername}
                  placeholder="Your name"
                  placeholderTextColor={ui.placeholder}
                />

                <Text style={styles.fieldLabel}>Email Address</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={editEmail}
                  onChangeText={setEditEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="you@example.com"
                  placeholderTextColor={ui.placeholder}
                />

                <TouchableOpacity
                  style={styles.menuRow}
                  onPress={() => {
                    setAccountOpen(false);
                    setCustomizeTab('interface');
                    setCustomizeModalOpen(true);
                  }}
                >
                  <View style={styles.flexOne}>
                    <Text style={styles.settingsSectionTitle}>
                      Personalized Theme &amp; Activity
                    </Text>
                    <Text style={styles.settingsHint}>
                      Map theme, interface hue, activity palettes &amp; pin appearance
                    </Text>
                  </View>
                  <Text style={styles.menuRowAction}>→</Text>
                </TouchableOpacity>

                {accountError && <Text style={styles.errorText}>{accountError}</Text>}
              </View>

              <View style={styles.settingsCard}>
                <Text style={styles.settingsSectionTitle}>
                  Backup Email ·{' '}
                  {userProfile?.recoveryEmail && userProfile?.recoveryEmailVerified
                    ? 'Verified'
                    : userProfile?.recoveryEmail
                      ? 'Unverified'
                      : 'Not Set'}
                </Text>
                <Text style={styles.settingsHint}>
                  Verify a backup email with a 6-digit code to enable Forgot Password recovery.
                </Text>

                <Text style={styles.fieldLabel}>Backup Email Address</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={recoveryEmailInput}
                  onChangeText={setRecoveryEmailInput}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder={userProfile?.email ?? 'backup@example.com'}
                  placeholderTextColor={ui.placeholder}
                />

                <TouchableOpacity
                  style={[styles.primaryBlackBtn, recoveryBusy && styles.btnBusy]}
                  disabled={recoveryBusy}
                  onPress={() => void handleSendRecoveryCode()}
                >
                  {recoveryAction === 'send' && <ActivityIndicator size="small" color={ui.ctaText} />}
                  <Text style={styles.primaryBlackText}>
                    {recoveryAction === 'send' ? 'Sending...' : 'Send Verification Code'}
                  </Text>
                </TouchableOpacity>

                {(recoveryCodeSentTo ||
                  (userProfile?.recoveryEmail && !userProfile?.recoveryEmailVerified)) && (
                  <>
                    <Text style={styles.fieldLabel}>6-Digit Code</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={recoveryCodeInput}
                      onChangeText={(t) => setRecoveryCodeInput(t.replace(/\D/g, '').slice(0, 6))}
                      keyboardType="number-pad"
                      maxLength={6}
                      placeholder="123456"
                      placeholderTextColor={ui.placeholder}
                    />
                    <TouchableOpacity
                      style={[styles.outlineBlackBtn, recoveryBusy && styles.btnBusy]}
                      disabled={recoveryBusy || recoveryCodeInput.trim().length !== 6}
                      onPress={() => void handleVerifyRecoveryEmail()}
                    >
                      {recoveryAction === 'verify' && (
                        <ActivityIndicator size="small" color={ui.ink} />
                      )}
                      <Text style={styles.outlineBlackText}>
                        {recoveryAction === 'verify' ? 'Verifying...' : 'Verify Email'}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}

                {Boolean(userProfile?.recoveryEmail) && (
                  <TouchableOpacity
                    style={[
                      styles.removePhotoBtn,
                      { flexDirection: 'row', alignItems: 'center', gap: 6 },
                    ]}
                    disabled={recoveryBusy}
                    onPress={() => void handleClearRecoveryEmail()}
                  >
                    {recoveryAction === 'clear' && (
                      <ActivityIndicator size="small" color={ui.ink} />
                    )}
                    <Text style={styles.removePhotoText}>
                      {recoveryAction === 'clear' ? 'Removing...' : 'Remove Backup Email'}
                    </Text>
                  </TouchableOpacity>
                )}

                {recoveryError && <Text style={styles.errorText}>{recoveryError}</Text>}
                {recoveryMessage && <Text style={styles.successText}>{recoveryMessage}</Text>}
              </View>

              <View style={styles.settingsCard}>
                <Text style={styles.settingsSectionTitle}>Change Password</Text>

                <Text style={styles.fieldLabel}>Current Password</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  secureTextEntry
                  placeholder="Current password"
                  placeholderTextColor={ui.placeholder}
                />

                <Text style={styles.fieldLabel}>New Password</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  secureTextEntry
                  placeholder="Minimum 8 characters"
                  placeholderTextColor={ui.placeholder}
                />

                <Text style={styles.fieldLabel}>Confirm New Password</Text>
                <TextInput
                  style={styles.fieldInput}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry
                  placeholder="Repeat new password"
                  placeholderTextColor={ui.placeholder}
                />

                {passwordError && <Text style={styles.errorText}>{passwordError}</Text>}
                {passwordMessage && <Text style={styles.successText}>{passwordMessage}</Text>}

                <TouchableOpacity
                  style={[styles.outlineBlackBtn, passwordBusy && styles.btnBusy]}
                  disabled={passwordBusy}
                  onPress={() => void handleChangePassword()}
                >
                  {passwordBusy && <ActivityIndicator size="small" color={ui.ink} />}
                  <Text style={styles.outlineBlackText}>
                    {passwordBusy ? 'Updating Password...' : 'Update Password'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <ColorPickerSheet
        visible={colorPickerTarget !== null}
        initialHex={colorPickerTarget === 'fuzz' ? editFuzzCircleColor : editHaloColor}
        palette={ui}
        fonts={fonts}
        onApply={(hex) => {
          if (colorPickerTarget === 'fuzz') {
            setEditFuzzCircleColor(hex);
          } else {
            setEditHaloColor(hex);
          }
          setColorPickerTarget(null);
        }}
        onClose={() => setColorPickerTarget(null)}
      />

      <MobileCustomizeModal
        visible={customizeModalOpen}
        initialTab={customizeTab}
        username={userProfile?.username ?? config.user?.username ?? 'You'}
        scheme={resolvedMapTheme}
        mapThemePreference={mapThemePreference}
        fonts={fonts}
        customization={customization}
        haloColor={editHaloColor}
        fuzzCircleColor={editFuzzCircleColor}
        onChangeMapTheme={(pref) => {
          setMapThemePreference(pref);
          onThemePreferenceChange?.(pref);
          void saveMapThemePreference(pref).catch(() => {});
        }}
        onSavePinAppearance={async (nextHalo, nextFuzz) => {
          if (!serverUrl || !accessToken || !userProfile) return;
          const res = await authedFetch('/api/auth/me', {
            method: 'PATCH',
            body: JSON.stringify({
              username: userProfile.username,
              email: userProfile.email,
              avatarUrl: userProfile.avatarUrl ?? null,
              haloColor: nextHalo,
              fuzzCircleColor: nextFuzz,
            }),
          });
          const body = (await res.json()) as {
            error?: string;
            accessToken?: string;
            refreshToken?: string;
            user?: MobileStoredConfig['user'];
          };
          if (!res.ok || !body.user) {
            throw new Error(body.error ?? `HTTP ${res.status}`);
          }
          setEditHaloColor(body.user.haloColor ?? null);
          setEditFuzzCircleColor(body.user.fuzzCircleColor ?? null);
          setUserProfile(body.user);
          if (body.accessToken) setAccessToken(body.accessToken);
          if (body.refreshToken) setRefreshToken(body.refreshToken);
          await saveStoredConfig({
            accessToken: body.accessToken ?? accessToken,
            refreshToken: body.refreshToken ?? refreshToken,
            user: body.user,
          });
          setLocations((prev) =>
            prev.map((loc) =>
              loc.userId === body.user!.id
                ? {
                    ...loc,
                    haloColor: body.user!.haloColor ?? null,
                    fuzzCircleColor: body.user!.fuzzCircleColor ?? null,
                  }
                : loc,
            ),
          );
        }}
        onUpdate={updateCustomization}
        onResetAll={resetCustomization}
        onClose={() => setCustomizeModalOpen(false)}
      />

      {/* Guest Share Links Modal */}
      <Modal
        visible={shareModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setShareModalOpen(false)}
      >
        <View pointerEvents="box-none" style={styles.flexOne}>
          <View style={[styles.sheetBackdrop, { marginBottom: insets.bottom }]}>
            <View style={[styles.sheetCard, { paddingBottom: 20 }]}>
              <View style={styles.sheetHeaderRow}>
                <Text style={styles.modalTitle}>Guest Share Links</Text>
                <TouchableOpacity style={styles.closePill} onPress={() => setShareModalOpen(false)}>
                  <Text style={styles.closeText}>Done</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.settingsHint}>
                People on the same link see only each other, never other group members.
              </Text>

              <TextInput
                style={styles.shareInput}
                value={shareLabelInput}
                onChangeText={setShareLabelInput}
                maxLength={80}
                placeholder="Label (optional, e.g. Meetup)"
                placeholderTextColor={ui.placeholder}
              />

              <View style={styles.themeSegmentGroup}>
                {(
                  [
                    [15, '15m'],
                    [60, '1h'],
                    [240, '4h'],
                    [1440, '24h'],
                  ] as const
                ).map(([mins, label]) => {
                  const active = shareDurationMinutes === mins;
                  return (
                    <TouchableOpacity
                      key={mins}
                      style={[
                        styles.themeSegmentBtn,
                        styles.flexOne,
                        { alignItems: 'center' },
                        active && styles.themeSegmentBtnActive,
                      ]}
                      onPress={() => setShareDurationMinutes(mins)}
                    >
                      <Text
                        style={[
                          styles.themeSegmentText,
                          active && styles.themeSegmentTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                style={styles.menuRow}
                onPress={() => setShareAllowMutual((v) => !v)}
              >
                <View style={styles.flexOne}>
                  <Text style={styles.settingsSectionTitle}>Mutual guest sharing</Text>
                  <Text style={styles.settingsHint}>
                    {shareAllowMutual
                      ? 'Guests can share their pins back on this link'
                      : 'View-only (only your pin is shown)'}
                  </Text>
                </View>
                <Text style={styles.menuRowAction}>{shareAllowMutual ? 'On' : 'Off'}</Text>
              </TouchableOpacity>

              {!shareLinksEnabled && (
                <Text style={styles.errorText}>
                  Creating new public share links is disabled by the Host Admin. You can still
                  view or revoke existing links below.
                </Text>
              )}

              <TouchableOpacity
                style={[
                  styles.openMapsBtn,
                  { alignItems: 'center', paddingVertical: 11, opacity: !shareLinksEnabled ? 0.45 : 1 },
                ]}
                disabled={!shareLinksEnabled || shareBusy || !activeGroup}
                onPress={() => void handleCreateMobileShareLink()}
              >
                <Text style={[styles.openMapsBtnText, { fontSize: 13 }]}>
                  {!shareLinksEnabled
                    ? 'Disabled by Admin'
                    : shareBusy
                      ? 'Creating...'
                      : 'Create Share Link'}
                </Text>
              </TouchableOpacity>

              {shareError && <Text style={styles.errorText}>{shareError}</Text>}

              <ScrollView style={{ maxHeight: 200 }} contentContainerStyle={{ gap: 8 }}>
                {shareLinksLoading && shareLinks.length === 0 ? (
                  <View style={styles.loadingDrawerRow}>
                    <ActivityIndicator size="small" color={ui.ink} />
                    <Text style={styles.settingsHint}>Loading share links…</Text>
                  </View>
                ) : shareLinks.length === 0 && shareLinksLoaded ? (
                  <Text style={styles.settingsHint}>No active share links yet.</Text>
                ) : null}
                {shareLinks.map((item) => {
                  const shareUrl = resolveMobileShareUrl(serverUrl, item);
                  return (
                    <View key={item.token} style={styles.shareLinkCard}>
                      <View style={styles.flexOne}>
                        <Text style={styles.settingsSectionTitle} numberOfLines={1}>
                          {item.label ?? `${item.groupName} Share`}
                        </Text>
                        <Text style={styles.settingsHint} numberOfLines={1}>
                          {item.allowGuestSharing
                            ? `${item.activeGuestCount} guest${item.activeGuestCount === 1 ? '' : 's'} · ${new Date(item.expiresAt).toLocaleTimeString()}`
                            : `View-only · ends ${new Date(item.expiresAt).toLocaleTimeString()}`}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.openMapsBtn}
                        onPress={() => void handleShareNativeLink(item)}
                      >
                        <Text style={styles.openMapsBtnText}>Share</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.shareOpenBtn}
                        onPress={() => void Linking.openURL(shareUrl)}
                      >
                        <Text style={styles.shareOpenBtnText}>Open</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.shareRevokeBtn}
                        disabled={shareBusy}
                        onPress={() => void handleRevokeMobileShareLink(item.token)}
                      >
                        <Text style={styles.shareRevokeBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        </View>
      </Modal>

      {/* Offline Map Cache Modal */}
      <Modal
        visible={offlineModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setOfflineModalOpen(false)}
      >
        <View pointerEvents="box-none" style={styles.flexOne}>
          <View style={[styles.sheetBackdrop, { marginBottom: insets.bottom }]}>
            <View style={[styles.sheetCard, { paddingBottom: 20 }]}>
              <View style={styles.sheetHeaderRow}>
                <Text style={styles.modalTitle}>Offline Map Cache</Text>
                <TouchableOpacity
                  style={styles.closePill}
                  onPress={() => setOfflineModalOpen(false)}
                >
                  <Text style={styles.closeText}>Done</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.settingsHint}>
                Downloads map tiles to your device so the map loads faster and works offline.
              </Text>

              <View style={styles.settingsCard}>
                <Text style={styles.fieldLabel}>Target Region</Text>
                <Text style={styles.settingsSectionTitle}>
                  {targetCacheRegion?.displayName ?? targetCacheRegion?.name ?? 'Primary Map Region'}
                </Text>
                <Text style={styles.settingsHint}>
                  Estimated download size:{' '}
                  {estimatingSize
                    ? 'Checking server...'
                    : estimatedRegionBytes
                      ? `~${formatCacheBytes(estimatedRegionBytes)}`
                      : 'Size reported on download start'}
                </Text>
              </View>

              {offlineMessage && <Text style={styles.successText}>{offlineMessage}</Text>}

              {cachingOffline && downloadProgress && (
                <View style={styles.settingsCard}>
                  <View style={styles.sheetHeaderRow}>
                    <Text style={styles.settingsSectionTitle}>
                      Downloading · {downloadProgress.percent}%
                    </Text>
                    <Text style={styles.settingsHint}>
                      {formatCacheBytes(downloadProgress.bytesWritten)}
                      {downloadProgress.totalBytes > 0
                        ? ` / ${formatCacheBytes(downloadProgress.totalBytes)}`
                        : ''}
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.min(100, Math.max(4, downloadProgress.percent))}%` },
                      ]}
                    />
                  </View>
                  <TouchableOpacity
                    style={styles.signOutFullBtn}
                    onPress={handleCancelOfflineDownload}
                  >
                    <Text style={styles.signOutFullText}>Cancel Download</Text>
                  </TouchableOpacity>
                </View>
              )}

              {cacheInfo?.exists && !cachingOffline && (
                <View style={styles.settingsCard}>
                  <Text style={styles.fieldLabel}>Stored On Device</Text>
                  <Text style={styles.settingsSectionTitle}>
                    {formatCacheBytes(cacheInfo.sizeBytes)} cached offline
                  </Text>
                  {cacheInfo.lastModified ? (
                    <Text style={styles.settingsHint}>
                      Updated {new Date(cacheInfo.lastModified).toLocaleString()}
                    </Text>
                  ) : null}
                </View>
              )}

              {!cachingOffline && (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.primaryBlackBtn, { flex: 1, justifyContent: 'center' }]}
                      onPress={() => void handleCacheOfflineMap()}
                    >
                      <Text style={styles.primaryBlackText}>
                        {cacheInfo?.exists ? 'Update Cached Map' : 'Download Map for Offline Use'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      accessibilityRole="switch"
                      accessibilityLabel="Auto update cached map daily"
                      accessibilityState={{ checked: offlineAutoUpdateDaily }}
                      activeOpacity={0.8}
                      onPress={() => void handleToggleOfflineAutoUpdate()}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: 12,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: offlineAutoUpdateDaily ? ui.ctaBg : ui.border,
                        backgroundColor: offlineAutoUpdateDaily ? ui.ctaBg : ui.surfaceMuted,
                      }}
                    >
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 999,
                          backgroundColor: offlineAutoUpdateDaily ? '#10b981' : ui.inkMuted,
                        }}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontFamily: APP_FONTS.semibold,
                          color: offlineAutoUpdateDaily ? ui.ctaText : ui.ink,
                        }}
                      >
                        Auto
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {offlineAutoUpdateDaily && (
                    <Text style={styles.settingsHint}>
                      Updates the cached map once a day.
                    </Text>
                  )}

                  {cacheInfo?.exists && (
                    <TouchableOpacity
                      style={styles.signOutFullBtn}
                      onPress={() => void handleDeleteCachedMap()}
                    >
                      <Text style={styles.signOutFullText}>Delete Cached Map</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Join Group via QR Modal */}
      <Modal visible={joinQrOpen} animationType="slide" onRequestClose={closeJoinQrModal}>
        <View pointerEvents="box-none" style={styles.flexOne}>
          <View
            style={[
              styles.modalWrap,
              { paddingTop: Math.max(insets.top + 8, 48), marginBottom: insets.bottom },
            ]}
          >
            {qrScanning ? (
              <View style={styles.scannerFull}>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={(res) => void handleMobileQrScanned(res)}
                />
                <View style={[styles.scannerOverlayBar, { bottom: 24 }]}>
                  <Text style={styles.scannerOverlayText}>Point camera at Admin Invite QR</Text>
                  <TouchableOpacity
                    style={styles.closePill}
                    onPress={() => setQrScanning(false)}
                  >
                    <Text style={styles.closeText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <>
                <View style={styles.modalHeader}>
                  <View style={styles.headerTitleFlex}>
                    <Text style={styles.modalTitle}>
                      {joinIsPrompt ? 'Were you invited to a group?' : 'Join Group via QR'}
                    </Text>
                    <Text style={styles.modalSubtitle}>
                      Scan an invite QR code or paste the invite link/token.
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.closePill} onPress={closeJoinQrModal}>
                    <Text style={styles.closeText}>{joinIsPrompt ? 'Skip' : 'Done'}</Text>
                  </TouchableOpacity>
                </View>

                <ScrollView contentContainerStyle={styles.settingsScroll}>
                  {qrPreview ? (
                    <View style={styles.settingsCard}>
                      <Text style={styles.fieldLabel}>Invite Preview</Text>
                      <Text style={styles.previewGroupName}>{qrPreview.groupName}</Text>
                      <Text style={styles.settingsHint}>
                        Role: {qrPreview.assignedRole} ·{' '}
                        {qrPreview.valid ? 'Active' : 'Expired / Used Up'}
                      </Text>
                      {qrError && <Text style={styles.errorText}>{qrError}</Text>}
                      <TouchableOpacity
                        style={[styles.primaryBlackBtn, qrLoading && styles.btnBusy]}
                        disabled={!qrPreview.valid || qrLoading}
                        onPress={() => void handleConfirmJoinInvite()}
                      >
                        {qrLoading && <ActivityIndicator size="small" color={ui.ctaText} />}
                        <Text style={styles.primaryBlackText}>
                          {qrLoading ? 'Joining...' : `Join ${qrPreview.groupName}`}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.outlineBlackBtn}
                        onPress={() => {
                          setQrPreview(null);
                          setQrError(null);
                        }}
                      >
                        <Text style={styles.outlineBlackText}>Scan Different QR</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      <View style={styles.settingsCard}>
                        <TouchableOpacity
                          style={styles.primaryBlackBtn}
                          onPress={async () => {
                            if (!cameraPermission?.granted) {
                              const next = await requestCameraPermission();
                              if (!next.granted) {
                                setQrError('Camera permission is required to scan QR codes.');
                                return;
                              }
                            }
                            setQrError(null);
                            setQrScanning(true);
                          }}
                        >
                          <Text style={styles.primaryBlackText}>Scan QR Code</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.settingsCard}>
                        <Text style={styles.fieldLabel}>Or Paste Invite Link / Token / JSON</Text>
                        <TextInput
                          style={styles.fieldInput}
                          value={qrPasteInput}
                          onChangeText={setQrPasteInput}
                          autoCapitalize="none"
                          placeholder="https://.../join?token=inv_... or inv_..."
                          placeholderTextColor={ui.placeholder}
                        />
                        {qrError && <Text style={styles.errorText}>{qrError}</Text>}
                        <TouchableOpacity
                          style={[styles.outlineBlackBtn, qrLoading && styles.btnBusy]}
                          disabled={qrLoading || !qrPasteInput.trim()}
                          onPress={() => void resolveMobileInvite(qrPasteInput)}
                        >
                          {qrLoading && <ActivityIndicator size="small" color={ui.ink} />}
                          <Text style={styles.outlineBlackText}>
                            {qrLoading ? 'Checking...' : 'Verify Invite'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}

                  {joinIsPrompt && (
                    <TouchableOpacity style={styles.closePill} onPress={closeJoinQrModal}>
                      <Text style={styles.skipPromptText}>Skip for now, take me to the map</Text>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>

      <MobileShareVideoModal
        visible={shareVideoModalOpen}
        serverUrl={serverUrl}
        accessToken={accessToken}
        groups={groups}
        activeGroupId={activeGroup?.id ?? null}
        places={places}
        selfCoord={selfCoord}
        pickedCoords={pickedVideoCoords}
        topInset={insets.top}
        bottomInset={insets.bottom}
        ui={ui}
        onStartPickOnMap={() => {
          setShareVideoModalOpen(false);
          setPickingVideoCoords(true);
        }}
        onClose={() => {
          setShareVideoModalOpen(false);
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
        onQueued={(pendingCount) => {
          setPickedVideoCoords(null);
          setQueuedMomentCount(pendingCount);
          setHubStatusMsg('Saved offline. Will upload when back online.');
        }}
      />

      <MobileLocationVideoPlayerModal
        snippet={activeVideoModal?.snippet ?? null}
        streamUri={
          activeVideoModal && activeGroup
            ? activeVideoModal.snippet.latitude === 0 &&
              activeVideoModal.snippet.longitude === 0 &&
              activeVideoModal.snippet.locationLabel
              ? `${serverUrl}/api/realtime/groups/${encodeURIComponent(
                  activeGroup.id,
                )}/attachments/${encodeURIComponent(activeVideoModal.snippet.id)}`
              : `${serverUrl}/api/realtime/groups/${encodeURIComponent(
                  activeGroup.id,
                )}/location-videos/${encodeURIComponent(activeVideoModal.snippet.id)}/stream`
            : null
        }
        fromStory={activeVideoModal?.fromStory}
        accessToken={accessToken}
        currentUserId={userProfile?.id}
        currentUserRole={userProfile?.role}
        serverUrl={serverUrl}
        ui={ui}
        onClose={() => setActiveVideoModal(null)}
        onDeleted={(snippetId) => {
          setLocationVideos((prev) => prev.filter((v) => v.id !== snippetId));
          setTrailsMoments((prev) => prev.filter((v) => v.id !== snippetId));
        }}
      />

      <MobileImageLightboxModal
        visible={Boolean(lightboxAttachment)}
        uri={
          lightboxAttachment && activeGroup
            ? `${serverUrl}/api/realtime/groups/${encodeURIComponent(
                activeGroup.id,
              )}/attachments/${encodeURIComponent(lightboxAttachment.id)}`
            : null
        }
        filename={lightboxAttachment?.originalFilename}
        accessToken={accessToken}
        onClose={() => setLightboxAttachment(null)}
      />
    </View>
  );
}

export function createMobileStyles(
  resolvedTheme: ResolvedMobileMapTheme,
  ui: OnboardingPalette = getOnboardingPalette(resolvedTheme),
) {
  const isDark = resolvedTheme === 'dark';
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: isDark ? '#0c141d' : '#cfe3ee' },
    map: { flex: 1 },
    marker: { alignItems: 'center' },
    markerLabel: {
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.94)' : 'rgba(255, 255, 255, 0.96)',
      color: ui.ink,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      marginBottom: 4,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      overflow: 'hidden',
    },
    markerLabelSelected: {
      backgroundColor: ui.ctaBg,
      color: ui.ctaText,
      borderColor: ui.ctaBg,
    },
    placeMarkerLabel: {
      fontSize: 10,
      fontFamily: APP_FONTS.bold,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 8,
      marginBottom: 3,
      borderWidth: 1,
      overflow: 'hidden',
    },
    placeMarkerPrivate: {
      backgroundColor: isDark ? 'rgba(30, 27, 75, 0.94)' : 'rgba(238, 242, 255, 0.96)',
      color: isDark ? '#c7d2fe' : '#3730a3',
      borderColor: isDark ? '#4338ca' : '#c7d2fe',
    },
    placeMarkerGroup: {
      backgroundColor: isDark ? 'rgba(19, 78, 74, 0.94)' : 'rgba(240, 253, 250, 0.96)',
      color: isDark ? '#99f6e4' : '#115e59',
      borderColor: isDark ? '#0f766e' : '#99f6e4',
    },
    placeMarkerDot: {
      width: 14,
      height: 14,
      borderRadius: 999,
      borderWidth: 2.5,
      backgroundColor: ui.surface,
    },
    draftPlacePin: {
      width: 18,
      height: 18,
      borderRadius: 999,
      backgroundColor: ui.ctaBg,
      borderWidth: 3,
      borderColor: ui.surface,
    },
    markerHalo: {
      width: 24,
      height: 24,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#0f172a',
      shadowOpacity: 0.18,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 4,
    },
    markerDot: { width: 12, height: 12, borderRadius: 999 },
    dotExact: { backgroundColor: ui.ink },
    dotFuzzed: { backgroundColor: '#d97706' },
    selfMarkerLabel: {
      backgroundColor: ui.ctaBg,
      color: ui.ctaText,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      marginBottom: 4,
      overflow: 'hidden',
    },
    selfMarkerHalo: {
      width: 26,
      height: 26,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: '#ffffff',
      alignItems: 'center',
      justifyContent: 'center',
    },
    selfMarkerDot: {
      width: 12,
      height: 12,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: '#ffffff',
    },
    avatarRing: {
      width: 36,
      height: 36,
      borderRadius: 999,
      borderWidth: 2.5,
      backgroundColor: '#18181b',
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 6,
      elevation: 4,
    },
    avatarRingSelected: {
      width: 42,
      height: 42,
      borderWidth: 3,
    },
    avatarRingSelf: {
      width: 36,
      height: 36,
      borderRadius: 999,
      borderWidth: 2.5,
      backgroundColor: '#18181b',
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 6,
      elevation: 4,
    },
    markerAvatarImg: { width: '100%', height: '100%' },
    topOverlay: {
      position: 'absolute',
      left: 14,
      right: 14,
      gap: 10,
    },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    groupPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: '66%',
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.94)' : 'rgba(255, 255, 255, 0.94)',
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.35 : 0.1,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 4,
    },
    groupPillName: { color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold, flexShrink: 1 },
    groupPillChevron: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.bold },
    pickingBanner: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: 'rgba(24, 24, 27, 0.94)',
      borderRadius: 999,
      borderWidth: isDark ? 1 : 0,
      borderColor: ui.borderStrong,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    pickingBannerText: { color: '#ffffff', fontSize: 12, fontFamily: APP_FONTS.bold },
    pickingCancelText: { color: '#93c5fd', fontSize: 12, fontFamily: APP_FONTS.bold },
    profileAvatarBtn: {
      width: 44,
      height: 44,
      borderRadius: 999,
      borderWidth: 2.5,
      backgroundColor: '#18181b',
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.38 : 0.2,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 5,
    },
    topAvatarImg: { width: '100%', height: '100%' },
    topAvatarInitial: { color: '#ffffff', fontSize: 15, fontFamily: APP_FONTS.bold },
    floatingControlsWrap: {
      position: 'absolute',
      left: 14,
      gap: 10,
      alignItems: 'flex-start',
    },
    floatingControlsRail: {
      gap: 10,
      alignItems: 'center',
    },
    mapActionBtn: {
      width: 48,
      height: 48,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.94)' : 'rgba(255, 255, 255, 0.96)',
      borderWidth: 1,
      borderColor: ui.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.36 : 0.14,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    mapActionBtnActive: {
      backgroundColor: ui.ctaBg,
      borderColor: ui.ctaBg,
    },
    mapOptionsPopover: {
      width: 244,
      borderRadius: 14,
      padding: 12,
      gap: 10,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.96)' : 'rgba(255, 255, 255, 0.97)',
      borderWidth: 1,
      borderColor: ui.borderStrong,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.42 : 0.16,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    mapOptionsHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    mapOptionsTitle: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    mapOptionsCloseText: {
      color: ui.ink,
      fontSize: 12,
      fontFamily: APP_FONTS.bold,
    },
    mapOptionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    mapOptionsLabel: {
      color: ui.ink,
      fontSize: 12,
      fontFamily: APP_FONTS.semibold,
    },
    mapOptionsPillBtn: {
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
      backgroundColor: ui.surfaceMuted,
      borderWidth: 1,
      borderColor: ui.border,
    },
    mapOptionsPillBtnActive: {
      backgroundColor: ui.ctaBg,
      borderColor: ui.ctaBg,
    },
    mapOptionsPillText: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    mapOptionsPillTextActive: {
      color: ui.ctaText,
    },
    mapOptionsSegment: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      borderRadius: 9,
      padding: 2,
      backgroundColor: ui.surfaceMuted,
    },
    mapOptionsSegBtn: {
      borderRadius: 7,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    mapOptionsSegBtnActive: {
      backgroundColor: ui.ctaBg,
    },
    mapOptionsSegText: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    mapOptionsSegTextActive: {
      color: ui.ctaText,
    },
    pinLiveBadge: {
      position: 'absolute',
      bottom: 6,
      right: 6,
      width: 8,
      height: 8,
      borderRadius: 999,
      backgroundColor: '#10b981',
      borderWidth: 1.5,
      borderColor: ui.surface,
    },
    floatingBadge: {
      position: 'absolute',
      top: -4,
      right: -4,
      backgroundColor: ui.ctaBg,
      borderRadius: 999,
      minWidth: 18,
      height: 18,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    floatingBadgeText: { color: ui.ctaText, fontSize: 10, fontFamily: APP_FONTS.bold },
    chatToastBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: 'rgba(24, 24, 27, 0.95)',
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.15)',
      shadowColor: '#000000',
      shadowOpacity: 0.24,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    loadingPillBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'center',
      gap: 8,
      backgroundColor: isDark ? 'rgba(24, 24, 27, 0.95)' : 'rgba(255, 255, 255, 0.96)',
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      shadowColor: '#000000',
      shadowOpacity: 0.14,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 5,
    },
    loadingPillText: {
      color: ui.ink,
      fontSize: 12,
      fontFamily: APP_FONTS.semibold,
    },
    loadingDrawerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 4,
    },
    chatToastTextWrap: { flex: 1 },
    chatToastSender: { color: '#e4e4e7', fontSize: 11, fontFamily: APP_FONTS.bold },
    chatToastBody: { color: '#ffffff', fontSize: 13, fontFamily: APP_FONTS.medium, marginTop: 1 },
    chatToastAction: { color: '#ffffff', fontSize: 12, fontFamily: APP_FONTS.bold },
    bottomSheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: ui.surface,
      borderTopWidth: isDark ? 1 : 0,
      borderTopColor: ui.border,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      paddingHorizontal: 16,
      paddingBottom: 12,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.45 : 0.14,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: -4 },
      elevation: 12,
    },
    sheetDragArea: {
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8,
    },
    sheetHandle: {
      alignSelf: 'center',
      width: 40,
      height: 4.5,
      borderRadius: 999,
      backgroundColor: ui.borderStrong,
    },
    drawerHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    drawerHeaderTitle: {
      color: ui.ink,
      fontSize: 15,
      fontFamily: APP_FONTS.bold,
      flex: 1,
    },
    drawerCollapseText: {
      color: ui.inkMuted,
      fontSize: 12,
      fontFamily: APP_FONTS.bold,
    },
    memberStripScroll: {
      flexGrow: 0,
      marginBottom: 8,
    },
    memberStrip: {
      gap: 8,
      paddingVertical: 4,
    },
    memberChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: ui.surfaceMuted,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    memberChipSelected: {
      backgroundColor: ui.ctaBg,
      borderColor: ui.ctaBg,
    },
    memberChipAvatar: { width: 18, height: 18, borderRadius: 999 },
    memberChipDot: { width: 7, height: 7, borderRadius: 999 },
    memberChipText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold },
    memberChipTextSelected: { color: ui.ctaText },
    openMapsBtn: {
      backgroundColor: ui.ctaBg,
      borderRadius: 10,
      paddingHorizontal: 11,
      paddingVertical: 8,
      justifyContent: 'center',
    },
    openMapsBtnText: {
      color: ui.ctaText,
      fontSize: 12,
      fontFamily: APP_FONTS.bold,
    },
    shareInput: {
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 13,
      color: ui.ink,
      fontFamily: APP_FONTS.regular,
    },
    shareLinkCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      padding: 10,
    },
    shareOpenBtn: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surface,
      paddingHorizontal: 9,
      paddingVertical: 7,
    },
    shareOpenBtnText: {
      color: ui.ink,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    shareRevokeBtn: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: ui.errorBorder,
      backgroundColor: ui.errorBg,
      paddingHorizontal: 8,
      paddingVertical: 7,
    },
    shareRevokeBtnText: {
      color: ui.errorText,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    drawerBodyScroll: { flex: 1 },
    drawerBodyContent: {
      paddingHorizontal: 12,
      paddingTop: 6,
      paddingBottom: 12,
      gap: 10,
    },
    memberDetailCard: {
      backgroundColor: ui.surfaceMuted,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 14,
      gap: 8,
    },
    memberDetailHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    memberDetailIdentity: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    memberDetailName: { color: ui.ink, fontSize: 16, fontFamily: APP_FONTS.bold },
    privacyStatusPill: {
      backgroundColor: ui.badgeSuccessBg,
      borderColor: ui.badgeSuccessBorder,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    privacyStatusFuzzed: {
      backgroundColor: ui.badgeWarnBg,
      borderColor: ui.badgeWarnBorder,
    },
    privacyStatusText: { color: ui.ink, fontSize: 10, fontFamily: APP_FONTS.bold },
    closeMiniText: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.bold },
    detailMetaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    detailMetaLabel: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.semibold },
    detailMetaValue: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold, flex: 1, textAlign: 'right' },
    detailMetaMono: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.mono,
    },
    detailActionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
    detailTrailBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 10,
      borderWidth: 1.5,
      borderColor: ui.ctaBg,
      backgroundColor: ui.surface,
      paddingVertical: 9,
    },
    detailTrailBtnActive: {
      backgroundColor: ui.ctaBg,
    },
    detailTrailBtnText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    detailTrailBtnTextActive: { color: ui.ctaText },
    trailModePillRow: {
      flexDirection: 'row',
      alignSelf: 'flex-start',
      gap: 4,
      backgroundColor: ui.surfaceChip,
      borderRadius: 9,
      padding: 3,
    },
    trailModePill: {
      borderRadius: 7,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    trailModePillActive: {
      backgroundColor: ui.ctaBg,
    },
    trailModePillText: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    trailModePillTextActive: {
      color: ui.ctaText,
    },
    trailPointCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: ui.surface,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: ui.border,
      shadowColor: '#000000',
      shadowOpacity: 0.16,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 5,
    },
    trailPointTitle: {
      color: ui.ink,
      fontSize: 12,
      fontFamily: APP_FONTS.bold,
    },
    trailPointMeta: {
      color: ui.inkMuted,
      fontSize: 11,
      marginTop: 2,
      fontFamily: APP_FONTS.regular,
    },
    trailPointClose: {
      color: ui.ink,
      fontSize: 11,
      fontFamily: APP_FONTS.bold,
    },
    detailFocusBtn: {
      borderRadius: 10,
      backgroundColor: ui.surfaceChip,
      paddingHorizontal: 14,
      justifyContent: 'center',
    },
    detailFocusBtnText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    emptyDrawerBox: {
      backgroundColor: ui.surfaceMuted,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 14,
    },
    placesSection: { gap: 10 },
    placesHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    addPlacePill: {
      backgroundColor: ui.ctaBg,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    addPlacePillText: { color: ui.ctaText, fontSize: 11, fontFamily: APP_FONTS.bold },
    placeFormCard: {
      backgroundColor: ui.surfaceMuted,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 12,
      gap: 8,
    },
    scopeChipRow: { gap: 6, paddingVertical: 2 },
    scopeChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    scopeChipActive: {
      backgroundColor: ui.ctaBg,
      borderColor: ui.ctaBg,
    },
    scopeChipText: { color: ui.inkSubtle, fontSize: 11, fontFamily: APP_FONTS.semibold },
    scopeChipTextActive: { color: ui.ctaText },
    radiusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    radiusChip: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    radiusChipActive: { backgroundColor: ui.ctaBg, borderColor: ui.ctaBg },
    radiusChipText: { color: ui.inkSubtle, fontSize: 11, fontFamily: APP_FONTS.semibold },
    radiusChipTextActive: { color: ui.ctaText },
    coordBtnRow: { flexDirection: 'row', gap: 8 },
    coordActionBtn: {
      flex: 1,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: ui.ctaBg,
      backgroundColor: ui.surface,
      paddingVertical: 8,
      alignItems: 'center',
    },
    coordActionText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    placeListItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    placeListItemActive: { borderColor: ui.ctaBg, backgroundColor: ui.surface },
    placeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    placeScopeTag: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
    placeTagPrivate: { backgroundColor: isDark ? 'rgba(99, 102, 241, 0.2)' : '#eef2ff' },
    placeTagShared: { backgroundColor: isDark ? 'rgba(20, 184, 166, 0.2)' : '#f0fdfa' },
    placeScopeTagText: { fontSize: 10, fontFamily: APP_FONTS.bold },
    placeTagTextPrivate: { color: isDark ? '#a5b4fc' : '#4338ca' },
    placeTagTextShared: { color: isDark ? '#5eead4' : '#0f766e' },
    placeDeleteBtn: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: ui.errorBg,
    },
    placeDeleteText: { color: ui.errorText, fontSize: 11, fontFamily: APP_FONTS.bold },
    tabBar: {
      flexDirection: 'row',
      gap: 8,
      paddingTop: 6,
    },
    tabItem: {
      flex: 1,
      borderRadius: 999,
      paddingVertical: 10,
      alignItems: 'center',
      backgroundColor: ui.surfaceMuted,
    },
    tabItemActive: { backgroundColor: ui.surfaceChip },
    tabLabel: { color: ui.inkSubtle, fontSize: 12, fontFamily: APP_FONTS.bold },
    tabLabelActive: { color: ui.ink },
    chatTabRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    unreadBadge: {
      backgroundColor: ui.ctaBg,
      borderRadius: 999,
      minWidth: 18,
      height: 18,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    unreadBadgeText: { color: ui.ctaText, fontSize: 10, fontFamily: APP_FONTS.bold },
    profileHubCard: { maxHeight: '86%' },
    hubIdentityRow: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, paddingRight: 8 },
    hubAvatarCircle: {
      width: 46,
      height: 46,
      borderRadius: 999,
      borderWidth: 2,
      backgroundColor: '#18181b',
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    hubAvatarInitial: { color: '#ffffff', fontSize: 17, fontFamily: APP_FONTS.bold },
    hubScroll: { gap: 10, paddingBottom: 16 },
    hubFeedbackBanner: {
      backgroundColor: ui.surfaceChip,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    hubFeedbackText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold },
    hubSectionCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      padding: 12,
      gap: 8,
    },
    hubSectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    hubInlineLink: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    segmentedRow: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: isDark ? '#3f3f46' : '#e4e4e7',
      borderRadius: 10,
      padding: 4,
    },
    segmentBtn: {
      flex: 1,
      borderRadius: 7,
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    segmentBtnActive: { backgroundColor: ui.ctaBg },
    segmentText: { color: ui.inkSubtle, fontSize: 12, fontFamily: APP_FONTS.bold },
    segmentTextActive: { color: ui.ctaText },
    locationPromptBody: { color: ui.inkSubtle, fontSize: 14, lineHeight: 20, fontFamily: APP_FONTS.regular },
    boldText: { color: ui.ink, fontFamily: APP_FONTS.bold },
    settingsLinkBtn: { alignSelf: 'center', paddingVertical: 6 },
    modalWrap: { flex: 1, backgroundColor: ui.canvas, paddingTop: 52 },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: ui.border,
    },
    modalTitle: { color: ui.ink, fontSize: 18, fontFamily: APP_FONTS.bold },
    modalSubtitle: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.regular },
    closePill: {
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    closeText: { color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold },
    chatList: { flex: 1, backgroundColor: ui.canvas },
    chatListContent: { padding: 16, gap: 10 },
    chatEmptyWrap: { paddingVertical: 40, alignItems: 'center' },
    chatEmptyText: { color: ui.inkMuted, fontSize: 13, textAlign: 'center', fontFamily: APP_FONTS.regular },
    dateSeparator: { alignItems: 'center', marginVertical: 8 },
    dateSeparatorText: {
      backgroundColor: ui.surfaceChip,
      color: ui.inkSubtle,
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 999,
      overflow: 'hidden',
    },
    chatMessageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginBottom: 4 },
    chatRowMine: { justifyContent: 'flex-end' },
    chatRowOther: { justifyContent: 'flex-start' },
    chatAvatarSlot: { width: 28, height: 28 },
    chatAvatarImg: { width: 28, height: 28, borderRadius: 999 },
    chatAvatarFallback: {
      width: 28,
      height: 28,
      borderRadius: 999,
      backgroundColor: ui.ctaBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chatAvatarInitials: { color: ui.ctaText, fontSize: 11, fontFamily: APP_FONTS.bold },
    chatColumn: { maxWidth: '78%' },
    chatColumnMine: { alignItems: 'flex-end' },
    chatColumnOther: { alignItems: 'flex-start' },
    chatMetaHeader: {
      color: ui.inkMuted,
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      marginBottom: 3,
      paddingHorizontal: 2,
    },
    chatBubble: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9 },
    chatBubbleMine: { backgroundColor: ui.ctaBg, borderBottomRightRadius: 4 },
    chatBubbleOther: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderBottomLeftRadius: 4,
    },
    chatBody: { fontSize: 14, lineHeight: 19, fontFamily: APP_FONTS.regular },
    chatBodyMine: { color: ui.ctaText },
    chatBodyOther: { color: ui.ink },
    chatTimeFooter: { color: ui.inkMuted, fontSize: 10, marginTop: 2, paddingHorizontal: 2, fontFamily: APP_FONTS.regular },
    chatTimeFooterMine: { color: ui.inkMuted, alignSelf: 'flex-end' },
    chatReceiptRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      marginTop: 2,
      paddingHorizontal: 2,
    },
    chatComposer: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 24,
      gap: 8,
      backgroundColor: ui.surface,
      borderTopWidth: 1,
      borderTopColor: ui.border,
    },
    chatInput: {
      flex: 1,
      backgroundColor: ui.surfaceMuted,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 10,
      color: ui.ink,
      fontSize: 14,
      fontFamily: APP_FONTS.regular,
    },
    sendIconBtn: {
      width: 40,
      height: 40,
      borderRadius: 999,
      backgroundColor: ui.ctaBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendIconBtnDisabled: { opacity: 0.4 },
    sendBtnText: { color: ui.ctaText, fontFamily: APP_FONTS.bold, fontSize: 16 },
    flexOne: { flex: 1 },
    sheetBackdrop: {
      flex: 1,
      backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(9, 9, 11, 0.45)',
      justifyContent: 'flex-end',
    },
    sheetCard: {
      backgroundColor: ui.surface,
      borderTopWidth: isDark ? 1 : 0,
      borderTopColor: ui.border,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 20,
      gap: 12,
    },
    sheetHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    sheetOptionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      padding: 14,
    },
    sheetOptionSelected: { backgroundColor: ui.ctaBg, borderColor: ui.ctaBg },
    menuRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    menuRowAction: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    themeSegmentGroup: {
      flexDirection: 'row',
      backgroundColor: isDark ? '#3f3f46' : '#e4e4e7',
      borderRadius: 8,
      padding: 2,
      gap: 2,
    },
    themeSegmentBtn: {
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 6,
    },
    themeSegmentBtnActive: {
      backgroundColor: ui.ctaBg,
    },
    themeSegmentText: {
      fontSize: 11,
      fontFamily: APP_FONTS.semibold,
      color: ui.inkSubtle,
    },
    themeSegmentTextActive: {
      color: ui.ctaText,
    },
    progressTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: ui.borderStrong,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 999, backgroundColor: ui.ctaBg },
    settingsScroll: { padding: 16, gap: 14, paddingBottom: 40 },
    settingsCard: {
      backgroundColor: ui.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 16,
      gap: 10,
    },
    avatarPreviewRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginBottom: 4,
    },
    settingsAvatarCircle: {
      width: 60,
      height: 60,
      borderRadius: 999,
      backgroundColor: '#18181b',
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    settingsAvatarImg: { width: '100%', height: '100%' },
    settingsAvatarInitial: { color: '#ffffff', fontSize: 22, fontFamily: APP_FONTS.bold },
    avatarMeta: { flex: 1, gap: 4 },
    settingsSectionTitle: { color: ui.ink, fontSize: 14, fontFamily: APP_FONTS.bold },
    settingsHint: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.regular },
    removePhotoBtn: {
      alignSelf: 'flex-start',
      backgroundColor: ui.surfaceChip,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      marginTop: 2,
    },
    removePhotoText: { color: ui.ink, fontSize: 11, fontFamily: APP_FONTS.semibold },
    fieldLabel: { color: ui.inkMuted, fontSize: 11, fontFamily: APP_FONTS.bold, textTransform: 'uppercase' },
    fieldInput: {
      backgroundColor: ui.surfaceMuted,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: ui.ink,
      fontSize: 14,
      fontFamily: APP_FONTS.regular,
    },
    errorText: { color: ui.errorText, fontSize: 12, fontFamily: APP_FONTS.semibold },
    successText: { color: ui.badgeSuccessText, fontSize: 12, fontFamily: APP_FONTS.semibold },
    primaryBlackBtn: {
      flexDirection: 'row',
      backgroundColor: ui.ctaBg,
      borderRadius: 999,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 4,
    },
    primaryBlackText: { color: ui.ctaText, fontSize: 13, fontFamily: APP_FONTS.bold },
    outlineBlackBtn: {
      flexDirection: 'row',
      backgroundColor: ui.secondaryBg,
      borderColor: ui.ctaBg,
      borderWidth: 1.5,
      borderRadius: 999,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 4,
    },
    outlineBlackText: { color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold },
    btnBusy: { opacity: 0.72 },
    signOutFullBtn: {
      backgroundColor: ui.surface,
      borderColor: ui.errorBorder,
      borderWidth: 1,
      borderRadius: 999,
      paddingVertical: 13,
      alignItems: 'center',
    },
    signOutFullText: { color: ui.errorText, fontSize: 13, fontFamily: APP_FONTS.bold },
    scannerFull: { flex: 1, backgroundColor: '#000000' },
    scannerOverlayBar: {
      position: 'absolute',
      bottom: 48,
      left: 20,
      right: 20,
      backgroundColor: 'rgba(24, 24, 27, 0.92)',
      borderRadius: 12,
      padding: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    scannerOverlayText: { color: '#ffffff', fontSize: 13, fontFamily: APP_FONTS.bold },
    headerTitleFlex: { flex: 1, paddingRight: 12 },
    previewGroupName: { color: ui.ink, fontSize: 18, fontFamily: APP_FONTS.bold },
    skipPromptText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold, textAlign: 'center' },
    videoCalloutCard: {
      backgroundColor: isDark ? 'rgba(24,24,27,0.96)' : 'rgba(255,255,255,0.97)',
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 9,
      paddingVertical: 5,
      marginBottom: 4,
      maxWidth: 170,
    },
    videoCalloutTitle: { color: ui.ink, fontSize: 10, fontFamily: APP_FONTS.bold },
    videoCalloutSub: { color: ui.inkMuted, fontSize: 9, fontFamily: APP_FONTS.regular },
    videoPinCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: ui.ctaBg,
      borderWidth: 2,
      borderColor: '#ffffff',
      alignItems: 'center',
      justifyContent: 'center',
    },
    videoPinFuzzed: { backgroundColor: '#f59e0b' },
    videoPinActive: {
      backgroundColor: '#059669',
      transform: [{ scale: 1.15 }],
    },
    videoPinPlayText: { color: '#ffffff', fontSize: 10, fontFamily: APP_FONTS.bold, marginLeft: 1 },
    videoPinDuration: {
      marginTop: 2,
      backgroundColor: 'rgba(9,9,11,0.85)',
      color: '#ffffff',
      fontSize: 9,
      fontFamily: APP_FONTS.bold,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 999,
      overflow: 'hidden',
    },
    videoRailBtnText: { color: ui.ink, fontSize: 14, fontFamily: APP_FONTS.bold },
    videoPickBanner: {
      position: 'absolute',
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      zIndex: 28,
    },
    videoPickBannerText: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.bold },
    videoPickCancelBtn: {
      backgroundColor: ui.surfaceChip,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    videoPickCancelText: { color: ui.ink, fontSize: 11, fontFamily: APP_FONTS.bold },
    chatMediaCard: {
      width: 220,
      borderRadius: 18,
      overflow: 'hidden',
    },
    chatMediaStack: {
      gap: 2,
    },
    chatAttImageFrameless: {
      width: 220,
      height: 165,
      backgroundColor: ui.surfaceMuted,
    },
    chatAttInlineVideoWrap: {
      borderRadius: 12,
      overflow: 'hidden',
    },
    chatMediaCaption: {
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chatAttImage: {
      width: 200,
      height: 150,
      borderRadius: 10,
      backgroundColor: ui.surfaceMuted,
    },
    chatAttFileCard: {
      borderRadius: 10,
      backgroundColor: ui.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 2,
      minWidth: 150,
    },
    chatAttFileCardMine: {
      backgroundColor:
        ui.ctaText === '#09090b' ? 'rgba(9, 9, 11, 0.08)' : 'rgba(255, 255, 255, 0.14)',
    },
    chatAttFileName: { color: ui.ink, fontSize: 12, fontFamily: APP_FONTS.semibold },
    chatAttFileSize: { color: ui.inkMuted, fontSize: 10, fontFamily: APP_FONTS.regular },
    chatAttFileSizeMine: {
      color: ui.ctaText === '#09090b' ? 'rgba(9, 9, 11, 0.68)' : 'rgba(255, 255, 255, 0.75)',
    },
    pendingAttBar: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: ui.border,
      backgroundColor: ui.surfaceMuted,
      gap: 6,
    },
    pendingAttChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      maxWidth: 170,
    },
    pendingAttText: { color: ui.ink, fontSize: 11, fontFamily: APP_FONTS.semibold, flexShrink: 1 },
    pendingAttRemove: { color: ui.inkMuted, fontSize: 12, fontFamily: APP_FONTS.bold },
    chatToolBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: ui.surfaceMuted,
      borderColor: ui.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chatToolBtnRecording: {
      width: 'auto',
      paddingHorizontal: 9,
      backgroundColor: '#e11d48',
      borderColor: '#e11d48',
    },
    chatToolBtnText: { color: ui.ink, fontSize: 13, fontFamily: APP_FONTS.bold },
  });
}
