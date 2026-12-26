import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ArrowLeft, Camera, ChevronDown, ChevronUp, MapPin, Play, X } from 'lucide-react-native';
import {
  isSafeAvatarUrl,
  isSafeHexColor,
  type ClusterableMapItem,
  type MapClusterGroup,
  type MapClusterItemKind,
} from '@loved-ones/shared';
import { Marker } from '@maplibre/maplibre-react-native';
import { FloatingSurface } from '../ui/floating-surface';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';
import { AnimatedPresence, MOTION_EASE_IN, MOTION_EASE_OUT } from '../ui/motion';
import type { AnimatedClusterSlot } from './mobile-map-clustering';

export interface MobileCameraBreadcrumb {
  label: string;
  center: [number, number];
  zoom: number;
}

export interface MobileClusterItemMeta {
  subtitle?: string;
  badge?: string;
  accentColor?: string;
  avatarUrl?: string | null;
  isFuzzed?: boolean;
}

export interface MobileClusterOverlayProps {
  tokens: MobileUiTokens;
  openCluster: MapClusterGroup | null;
  openClusterHeading?: string | null;
  itemMetaMap: ReadonlyMap<string, MobileClusterItemMeta>;
  cameraHistory: readonly MobileCameraBreadcrumb[];
  bottomOffset: number;
  onBackCamera: () => void;
  onDismissBackBreadcrumb: () => void;
  onSelectItem: (item: ClusterableMapItem) => void;
  onCloseCluster: () => void;
}

interface SectionGroup {
  kind: MapClusterItemKind;
  title: string;
  items: ClusterableMapItem[];
}

function groupBySection(items: readonly ClusterableMapItem[]): SectionGroup[] {
  const people = items.filter((i) => i.kind === 'member');
  const moments = items.filter((i) => i.kind === 'video');
  const places = items.filter((i) => i.kind === 'place');
  const out: SectionGroup[] = [];
  if (people.length > 0) out.push({ kind: 'member', title: 'People', items: people });
  if (moments.length > 0) out.push({ kind: 'video', title: 'Moments', items: moments });
  if (places.length > 0) out.push({ kind: 'place', title: 'Places', items: places });
  return out;
}

function formatSummary(groups: readonly SectionGroup[]): string {
  return groups
    .map((g) => {
      const n = g.items.length;
      if (g.kind === 'member') return `${n} ${n === 1 ? 'Person' : 'People'}`;
      if (g.kind === 'video') return `${n} ${n === 1 ? 'Moment' : 'Moments'}`;
      return `${n} ${n === 1 ? 'Place' : 'Places'}`;
    })
    .join(' · ');
}

function ItemThumb({
  tokens,
  item,
  meta,
}: {
  tokens: MobileUiTokens;
  item: ClusterableMapItem;
  meta?: MobileClusterItemMeta;
}) {
  if (item.kind === 'place') {
    const color = isSafeHexColor(meta?.accentColor ?? item.previewColor)
      ? (meta?.accentColor ?? item.previewColor)!
      : '#0d9488';
    return (
      <View
        style={[
          styles.placeThumb,
          {
            borderColor: color,
            backgroundColor: tokens.isDark ? '#18181b' : '#ffffff',
          },
        ]}
      >
        <MapPin size={13} color={color} strokeWidth={2.2} />
      </View>
    );
  }

  if (item.kind === 'video') {
    const isPhoto = meta?.badge === 'Photo';
    return (
      <View
        style={[
          styles.videoThumb,
          {
            borderColor: meta?.isFuzzed
              ? 'rgba(251, 191, 36, 0.75)'
              : tokens.isDark
                ? '#3f3f46'
                : '#e4e4e7',
          },
        ]}
      >
        {isPhoto ? (
          <Camera size={12} color="#ffffff" strokeWidth={2.2} />
        ) : (
          <Play size={12} color="#ffffff" fill="#ffffff" />
        )}
      </View>
    );
  }

  const color = isSafeHexColor(meta?.accentColor ?? item.previewColor)
    ? (meta?.accentColor ?? item.previewColor)!
    : '#10b981';
  const avatar = isSafeAvatarUrl(meta?.avatarUrl ?? item.previewAvatarUrl)
    ? (meta?.avatarUrl ?? item.previewAvatarUrl)!
    : null;

  return (
    <View
      style={[
        styles.memberThumb,
        {
          borderColor: color,
          backgroundColor: tokens.trackBg,
        },
      ]}
    >
      {avatar ? (
        <Image source={{ uri: avatar }} style={styles.memberThumbImg} />
      ) : (
        <Text style={[styles.memberThumbInitial, { color: tokens.palette.ink }]}>
          {item.label.slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

/**
 * Compact collapsed cluster pill rendered inside a MapLibre `<Marker>` matching web's `.lo-cluster-pill`,
 * with smooth blob bump on merge/split and shrinking fade-out when absorbed as a ghost.
 */
export function MobileClusterPill({
  tokens,
  cluster,
  label,
  active,
  bumpNonce = 0,
  isGhost = false,
  onPress,
}: {
  tokens: MobileUiTokens;
  cluster: MapClusterGroup;
  label: string;
  active: boolean;
  bumpNonce?: number;
  isGhost?: boolean;
  onPress: () => void;
}) {
  const previewItems = cluster.items.slice(0, 3);
  const overflowCount = Math.max(0, cluster.items.length - 1);
  const scaleAnim = useRef(new Animated.Value(isGhost ? 1 : 0.88)).current;
  const opacityAnim = useRef(new Animated.Value(isGhost ? 1 : 0)).current;
  const prevBumpNonceRef = useRef(bumpNonce);

  useEffect(() => {
    if (tokens.reducedMotion) {
      scaleAnim.setValue(isGhost ? 0.85 : 1);
      opacityAnim.setValue(isGhost ? 0 : 1);
      return;
    }

    if (isGhost) {
      scaleAnim.stopAnimation();
      opacityAnim.stopAnimation();
      Animated.timing(scaleAnim, {
        toValue: 0.72,
        duration: 210,
        easing: MOTION_EASE_IN,
        useNativeDriver: true,
      }).start();
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 210,
        easing: MOTION_EASE_IN,
        useNativeDriver: true,
      }).start();
      return;
    }

    // Run scale and opacity independently (not Animated.parallel) so a merge/split
    // scale bump calling scaleAnim.stopAnimation() can never freeze opacity at 0.
    Animated.timing(scaleAnim, {
      toValue: 1,
      duration: 220,
      easing: MOTION_EASE_OUT,
      useNativeDriver: true,
    }).start();
    Animated.timing(opacityAnim, {
      toValue: 1,
      duration: 180,
      easing: MOTION_EASE_OUT,
      useNativeDriver: true,
    }).start();
  }, [isGhost, tokens.reducedMotion, scaleAnim, opacityAnim]);

  useEffect(() => {
    if (isGhost || tokens.reducedMotion) {
      prevBumpNonceRef.current = bumpNonce;
      return;
    }
    if (bumpNonce <= prevBumpNonceRef.current) return;
    prevBumpNonceRef.current = bumpNonce;
    scaleAnim.stopAnimation();
    Animated.sequence([
      Animated.timing(scaleAnim, {
        toValue: 1.13,
        duration: 110,
        easing: MOTION_EASE_OUT,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 5,
        tension: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [bumpNonce, isGhost, tokens.reducedMotion, scaleAnim]);

  return (
    <Animated.View
      pointerEvents={isGhost ? 'none' : 'auto'}
      style={{
        opacity: opacityAnim,
        transform: [{ scale: scaleAnim }],
      }}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        disabled={isGhost}
        onPress={onPress}
        style={[
          styles.pillContainer,
          {
            backgroundColor: active ? tokens.activeBg : tokens.floatingBg,
            borderColor: active ? tokens.activeBg : tokens.floatingBorder,
            boxShadow: tokens.isDark
              ? '0 6px 18px rgba(0,0,0,0.45)'
              : '0 6px 18px rgba(9,9,11,0.18)',
          },
        ]}
      >
      <View style={styles.pillAvatarStack}>
        {previewItems.map((item, idx) => {
          const overlapStyle = idx > 0 ? { marginLeft: -6 } : null;
          if (item.kind === 'video') {
            return (
              <View key={item.key} style={[styles.pillVideoDot, overlapStyle]}>
                <Play size={8} color="#ffffff" fill="#ffffff" />
              </View>
            );
          }
          if (item.kind === 'place') {
            const color = isSafeHexColor(item.previewColor) ? item.previewColor! : '#0d9488';
            return (
              <View
                key={item.key}
                style={[
                  styles.pillPlaceDot,
                  { borderColor: color },
                  overlapStyle,
                ]}
              >
                <View style={[styles.pillPlaceInner, { backgroundColor: color }]} />
              </View>
            );
          }
          const color = isSafeHexColor(item.previewColor) ? item.previewColor! : '#10b981';
          const avatar = isSafeAvatarUrl(item.previewAvatarUrl) ? item.previewAvatarUrl! : null;
          return (
            <View
              key={item.key}
              style={[
                styles.pillMemberDot,
                { backgroundColor: color, borderColor: active ? tokens.activeBg : '#ffffff' },
                overlapStyle,
              ]}
            >
              {avatar ? (
                <Image source={{ uri: avatar }} style={styles.pillMemberImg} />
              ) : (
                <Text style={styles.pillMemberText}>
                  {item.label.slice(0, 1).toUpperCase()}
                </Text>
              )}
            </View>
          );
        })}
      </View>

      <Text
        numberOfLines={1}
        style={[
          styles.pillLabel,
          { color: active ? tokens.activeFg : tokens.palette.ink },
        ]}
      >
        {label}
      </Text>

      <View
        style={[
          styles.pillCountBadge,
          {
            backgroundColor: active
              ? 'rgba(0,0,0,0.16)'
              : tokens.activeBg,
          },
        ]}
      >
        <Text
          style={[
            styles.pillCountText,
            { color: active ? tokens.activeFg : tokens.activeFg },
          ]}
        >
          +{overflowCount}
        </Text>
      </View>
    </TouchableOpacity>
    </Animated.View>
  );
}

export const AnimatedClusterMarker = React.memo(function AnimatedClusterMarker({
  slot,
  tokens,
  active,
  displayLabel,
  onPress,
}: {
  slot: AnimatedClusterSlot;
  tokens: MobileUiTokens;
  active: boolean;
  displayLabel?: string;
  onPress: () => void;
}) {
  const [coord, setCoord] = useState<[number, number]>([
    slot.fromLng,
    slot.fromLat,
  ]);
  const currentRef = useRef<[number, number]>([slot.fromLng, slot.fromLat]);

  useEffect(() => {
    const startLng = currentRef.current[0];
    const startLat = currentRef.current[1];
    const dLng = slot.toLng - startLng;
    const dLat = slot.toLat - startLat;
    const hasDelta = Math.abs(dLng) >= 1e-6 || Math.abs(dLat) >= 1e-6;

    if (!hasDelta || tokens.reducedMotion) {
      currentRef.current = [slot.toLng, slot.toLat];
      setCoord([slot.toLng, slot.toLat]);
      return;
    }

    const durationMs = slot.isGhost ? 210 : 220;
    const startedAt = Date.now();
    let frameId: number | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const t = Math.min(1, (Date.now() - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const nextLng = startLng + dLng * eased;
      const nextLat = startLat + dLat * eased;
      currentRef.current = [nextLng, nextLat];
      setCoord([nextLng, nextLat]);
      if (t < 1) {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, [slot.transitionId, slot.toLng, slot.toLat, slot.isGhost, tokens.reducedMotion]);

  return (
    <Marker
      id={slot.slotId}
      lngLat={coord}
      onPress={slot.isGhost ? undefined : onPress}
    >
      <MobileClusterPill
        tokens={tokens}
        cluster={slot.cluster}
        label={displayLabel ?? slot.cluster.summary.primaryLabel}
        active={active}
        bumpNonce={slot.bumpNonce}
        isGhost={slot.isGhost}
        onPress={onPress}
      />
    </Marker>
  );
});

/**
 * Direct mobile port of web's `ClusterOverlay.tsx` phone experience:
 * - Floating `← Back to <label>` breadcrumb (auto-dismisses after 5s when ignored)
 * - Thumb-friendly horizontal snap Card Strip above the bottom dock
 * - Grouped `View all (N)` overflow card with collapsible `People` / `Moments` / `Places` sections
 */
export const MobileClusterOverlay = React.memo(function MobileClusterOverlay({
  tokens,
  openCluster,
  openClusterHeading,
  itemMetaMap,
  cameraHistory,
  bottomOffset,
  onBackCamera,
  onDismissBackBreadcrumb,
  onSelectItem,
  onCloseCluster,
}: MobileClusterOverlayProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<MapClusterItemKind>>(
    () => new Set(),
  );

  useEffect(() => {
    setOverflowOpen(false);
    setCollapsedSections(new Set());
  }, [openCluster?.clusterId]);

  const topBreadcrumb =
    cameraHistory.length > 0 ? cameraHistory[cameraHistory.length - 1] : null;
  const topBreadcrumbKey = topBreadcrumb
    ? `${topBreadcrumb.label}:${topBreadcrumb.zoom}:${topBreadcrumb.center[0]}:${topBreadcrumb.center[1]}`
    : null;

  // Auto-dismiss "Back to <label>" after 5 seconds when ignored (matching web PR #75).
  useEffect(() => {
    if (!topBreadcrumbKey) return;
    const timer = setTimeout(() => {
      onDismissBackBreadcrumb();
    }, 5000);
    return () => clearTimeout(timer);
  }, [topBreadcrumbKey, onDismissBackBreadcrumb]);

  const groups = useMemo(
    () => (openCluster ? groupBySection(openCluster.items) : []),
    [openCluster],
  );
  const orderedItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const summaryText = useMemo(() => formatSummary(groups), [groups]);

  const hasPlaceAnchor =
    openCluster && openCluster.summary.counts.place === 1
      ? openCluster.items.find((i) => i.kind === 'place')?.label
      : null;
  const headingText =
    openClusterHeading?.trim() ||
    (hasPlaceAnchor ? `At ${hasPlaceAnchor}` : openCluster?.summary.primaryLabel ?? '');

  const stripCards = orderedItems.length > 4 ? orderedItems.slice(0, 4) : orderedItems;
  const showFloatingBack = Boolean(topBreadcrumb) && !openCluster;

  function toggleSection(kind: MapClusterItemKind) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* Standalone Floating ← Back Camera Breadcrumb */}
      <AnimatedPresence
        visible={showFloatingBack && Boolean(topBreadcrumb)}
        variant="pill"
        reducedMotion={tokens.reducedMotion}
        pointerEvents="box-none"
        style={[styles.floatingBackWrap, { bottom: bottomOffset }]}
      >
        {topBreadcrumb ? (
          <Pressable
            testID="cluster-back-breadcrumb"
            onPress={onBackCamera}
            accessibilityRole="button"
            accessibilityLabel={`Zoom back out to ${topBreadcrumb.label}`}
            style={({ pressed }) => [
              styles.floatingBackPill,
              {
                backgroundColor: tokens.floatingBg,
                borderColor: tokens.floatingBorder,
                transform: [{ scale: pressed ? 0.96 : 1 }],
                boxShadow: tokens.isDark
                  ? '0 10px 26px rgba(0,0,0,0.45)'
                  : '0 10px 26px rgba(9,9,11,0.20)',
              },
            ]}
          >
            <ArrowLeft size={14} color={tokens.palette.ink} strokeWidth={2.2} />
            <Text style={[styles.floatingBackText, { color: tokens.palette.ink }]}>
              Back to {topBreadcrumb.label}
            </Text>
          </Pressable>
        ) : null}
      </AnimatedPresence>

      {/* Phone Horizontal Snap-Scrolling Card Strip */}
      <AnimatedPresence
        visible={Boolean(openCluster && !overflowOpen)}
        variant="float-up"
        reducedMotion={tokens.reducedMotion}
        pointerEvents="box-none"
        style={[styles.stripWrap, { bottom: bottomOffset }]}
      >
        <View
          testID="cluster-card-strip"
          pointerEvents="box-none"
          style={styles.stripInner}
        >
          <View style={styles.stripHeaderRow} pointerEvents="box-none">
            <View style={styles.stripHeaderLeft}>
              {topBreadcrumb ? (
                <Pressable
                  onPress={onBackCamera}
                  style={[
                    styles.miniChip,
                    {
                      backgroundColor: tokens.floatingBg,
                      borderColor: tokens.floatingBorder,
                    },
                  ]}
                >
                  <ArrowLeft size={12} color={tokens.palette.ink} />
                  <Text style={[styles.miniChipText, { color: tokens.palette.ink }]}>
                    {topBreadcrumb.label}
                  </Text>
                </Pressable>
              ) : null}
              <View
                style={[
                  styles.miniChip,
                  {
                    backgroundColor: tokens.floatingBg,
                    borderColor: tokens.floatingBorder,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.miniChipText, { color: tokens.palette.ink }]}
                >
                  {summaryText}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={onCloseCluster}
              accessibilityLabel="Close card strip"
              style={[
                styles.stripCloseBtn,
                {
                  backgroundColor: tokens.floatingBg,
                  borderColor: tokens.floatingBorder,
                },
              ]}
            >
              <X size={14} color={tokens.palette.errorText} />
            </Pressable>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={156}
            decelerationRate="fast"
            contentContainerStyle={styles.stripScrollContent}
          >
            {stripCards.map((item) => {
              const meta = itemMetaMap.get(item.key);
              const kindSub =
                item.kind === 'video'
                  ? `Moment${meta?.badge ? ` · ${meta.badge}` : ''}`
                  : item.kind === 'place'
                    ? `Place${meta?.badge ? ` · ${meta.badge}` : ''}`
                    : meta?.badge || meta?.subtitle || '';

              return (
                <Pressable
                  key={item.key}
                  onPress={() => onSelectItem(item)}
                  style={({ pressed }) => [
                    styles.stripCard,
                    {
                      backgroundColor: tokens.floatingBg,
                      borderColor: tokens.floatingBorder,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                      boxShadow: tokens.isDark
                        ? '0 10px 24px rgba(0,0,0,0.45)'
                        : '0 10px 24px rgba(9,9,11,0.18)',
                    },
                  ]}
                >
                  <ItemThumb tokens={tokens} item={item} meta={meta} />
                  <View style={styles.stripCardText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.stripCardTitle, { color: tokens.palette.ink }]}
                    >
                      {item.label}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.stripCardSub, { color: tokens.palette.inkMuted }]}
                    >
                      {kindSub}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            {orderedItems.length > stripCards.length ? (
              <Pressable
                onPress={() => setOverflowOpen(true)}
                style={({ pressed }) => [
                  styles.viewAllCard,
                  {
                    backgroundColor: tokens.floatingBg,
                    borderColor: tokens.palette.borderStrong,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text style={[styles.viewAllText, { color: tokens.palette.ink }]}>
                  View all ({orderedItems.length})
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </AnimatedPresence>

      {/* Grouped Overflow Card ("View all (N)") with Collapsible People / Moments / Places */}
      <AnimatedPresence
        visible={Boolean(openCluster && overflowOpen)}
        variant="sheet"
        reducedMotion={tokens.reducedMotion}
        pointerEvents="box-none"
        style={[styles.overflowWrap, { bottom: bottomOffset }]}
      >
          <FloatingSurface
            tokens={tokens}
            elevated
            borderRadius={16}
            testID="cluster-overflow-card"
          >
            <View style={[styles.overflowHeader, { borderBottomColor: tokens.divider }]}>
              <Text
                numberOfLines={1}
                style={[styles.overflowHeading, { color: tokens.palette.ink }]}
              >
                {headingText}
              </Text>
              <Pressable
                onPress={() => setOverflowOpen(false)}
                style={[
                  styles.doneBtn,
                  {
                    borderColor: tokens.palette.border,
                    backgroundColor: tokens.rowBg,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              >
                <Text style={[styles.doneBtnText, { color: tokens.palette.ink }]}>
                  Done
                </Text>
              </Pressable>
            </View>

            <ScrollView
              style={styles.overflowScroll}
              contentContainerStyle={styles.overflowBody}
              keyboardShouldPersistTaps="handled"
            >
              {groups.map((group) => {
                const isCollapsed = collapsedSections.has(group.kind);
                return (
                  <View key={group.kind} style={styles.overflowSection}>
                    <Pressable
                      onPress={() => toggleSection(group.kind)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: !isCollapsed }}
                      style={styles.sectionHeaderBtn}
                    >
                      <Text
                        style={[
                          styles.sectionTitle,
                          { color: tokens.palette.inkMuted },
                        ]}
                      >
                        {group.title}
                      </Text>
                      <View style={styles.sectionCountWrap}>
                        <Text
                          style={[
                            styles.sectionCount,
                            { color: tokens.palette.inkMuted },
                          ]}
                        >
                          {group.items.length}
                        </Text>
                        {isCollapsed ? (
                          <ChevronDown size={14} color={tokens.palette.inkMuted} />
                        ) : (
                          <ChevronUp size={14} color={tokens.palette.inkMuted} />
                        )}
                      </View>
                    </Pressable>

                    {!isCollapsed && (
                      <View style={styles.sectionItems}>
                        {group.items.map((item) => {
                          const meta = itemMetaMap.get(item.key);
                          return (
                            <Pressable
                              key={item.key}
                              onPress={() => {
                                setOverflowOpen(false);
                                onSelectItem(item);
                              }}
                              style={({ pressed }) => [
                                styles.overflowItemRow,
                                {
                                  borderColor: tokens.palette.border,
                                  backgroundColor: pressed ? tokens.trackBg : tokens.rowBg,
                                  borderRadius: tokens.radius.card,
                                },
                              ]}
                            >
                              <ItemThumb tokens={tokens} item={item} meta={meta} />
                              <View style={styles.stripCardText}>
                                <Text
                                  numberOfLines={1}
                                  style={[styles.stripCardTitle, { color: tokens.palette.ink }]}
                                >
                                  {item.label}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  style={[styles.stripCardSub, { color: tokens.palette.inkMuted }]}
                                >
                                  {meta?.badge || meta?.subtitle || ''}
                                </Text>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </FloatingSurface>
      </AnimatedPresence>
    </View>
  );
});

const styles = StyleSheet.create({
  floatingBackWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  floatingBackPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  floatingBackText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  stripWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
  stripInner: {
    gap: 6,
  },
  stripHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stripHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  miniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 1,
  },
  miniChipText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  stripCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripScrollContent: {
    gap: 8,
    paddingVertical: 2,
  },
  stripCard: {
    width: 148,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  stripCardText: {
    flex: 1,
    minWidth: 0,
  },
  stripCardTitle: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  stripCardSub: {
    fontSize: 11,
    fontFamily: APP_FONTS.regular,
    marginTop: 1,
  },
  viewAllCard: {
    width: 116,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
    borderCurve: 'continuous',
  },
  viewAllText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  overflowWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
  overflowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  overflowHeading: {
    flex: 1,
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
  },
  doneBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  doneBtnText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  overflowScroll: {
    maxHeight: 320,
  },
  overflowBody: {
    padding: 12,
    gap: 10,
  },
  overflowSection: {
    gap: 6,
  },
  sectionHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  sectionTitle: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  sectionCountWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sectionCount: {
    fontSize: 10,
    fontFamily: APP_FONTS.monoMedium,
    fontVariant: ['tabular-nums'],
  },
  sectionItems: {
    gap: 6,
  },
  overflowItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  placeThumb: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoThumb: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#18181b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberThumb: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  memberThumbImg: {
    width: '100%',
    height: '100%',
  },
  memberThumbInitial: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  pillContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 5,
    paddingRight: 7,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 210,
  },
  pillAvatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pillMemberDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pillMemberImg: {
    width: '100%',
    height: '100%',
  },
  pillMemberText: {
    fontSize: 9,
    fontFamily: APP_FONTS.bold,
    color: '#ffffff',
  },
  pillVideoDot: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: '#18181b',
    borderWidth: 1.5,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPlaceDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPlaceInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pillLabel: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
    flexShrink: 1,
  },
  pillCountBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pillCountText: {
    fontSize: 10,
    fontFamily: APP_FONTS.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
});
