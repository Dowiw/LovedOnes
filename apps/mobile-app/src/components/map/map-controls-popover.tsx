import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  ChevronLeft,
  LocateFixed,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  Radio,
  Route,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react-native';
import { isSafeAvatarUrl } from '@loved-ones/shared';
import type { MapLabelLanguage, ResolvedMobileMapTheme } from '../../services/pmtilesStyle';
import type { MobileMapThemePreference } from '../../services/secureConfig';
import { CompassNeedleIcon } from '../MapControlsIcons';
import { DisclosureRow } from '../ui/disclosure-row';
import { FloatingIconButton, FloatingSurface } from '../ui/floating-surface';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';
import { AnimatedContentSwap, AnimatedPresence } from '../ui/motion';
import { SegmentedControl, SwitchPill } from '../ui/segmented-control';

export type MobileControlsViewMode = 'main' | 'customizations';

export interface MapControlsPopoverProps {
  tokens: MobileUiTokens;
  open: boolean;
  view: MobileControlsViewMode;
  tracking: boolean;
  hasSelfLocation: boolean;
  pingBusy: boolean;
  queuedCount: number;
  statusHint?: string | null;
  mapBearing: number;
  showTerminator: boolean;
  labelLanguage: MapLabelLanguage;
  mapThemePreference: MobileMapThemePreference;
  resolvedMapTheme: ResolvedMobileMapTheme;
  username: string;
  avatarUrl?: string | null;
  onToggleOpen: () => void;
  onChangeView: (next: MobileControlsViewMode) => void;
  onToggleGps: () => void;
  onCenterSelf: () => void;
  onSendPing: () => void;
  onZoomStep: (delta: -1 | 1) => void;
  onResetNorth: () => void;
  onToggleTerminator: () => void;
  onChangeLabelLanguage: (lang: MapLabelLanguage) => void;
  onChangeMapTheme: (pref: MobileMapThemePreference) => void;
  onOpenInterfaceTheme: () => void;
  onOpenMapColors: () => void;
  onOpenAccount: () => void;
}

/**
 * Direct mobile port of web's Bottom-Left Progressive Disclosure Controls
 * (`SlidersHorizontal` / `X` trigger + Main Controls + `< Customizations` sub-view).
 */
export const MapControlsPopover = React.memo(function MapControlsPopover({
  tokens,
  open,
  view,
  tracking,
  hasSelfLocation,
  pingBusy,
  queuedCount,
  statusHint,
  mapBearing,
  showTerminator,
  labelLanguage,
  mapThemePreference,
  resolvedMapTheme,
  username,
  avatarUrl,
  onToggleOpen,
  onChangeView,
  onToggleGps,
  onCenterSelf,
  onSendPing,
  onZoomStep,
  onResetNorth,
  onToggleTerminator,
  onChangeLabelLanguage,
  onChangeMapTheme,
  onOpenInterfaceTheme,
  onOpenMapColors,
  onOpenAccount,
}: MapControlsPopoverProps) {
  const safeAvatar = isSafeAvatarUrl(avatarUrl ?? null) ? avatarUrl! : null;

  return (
    <View style={styles.root} pointerEvents="box-none">
      <AnimatedPresence
        visible={open}
        variant="float-up"
        reducedMotion={tokens.reducedMotion}
        style={styles.popoverShell}
      >
        <FloatingSurface
          tokens={tokens}
          elevated
          testID="mobile-controls-popover"
          style={styles.popoverInnerFull}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.popoverContent}
            keyboardShouldPersistTaps="handled"
          >
            <AnimatedContentSwap swapKey={view} reducedMotion={tokens.reducedMotion}>
            {view === 'customizations' ? (
              <View style={styles.sectionStack}>
                {/* Header: < Customizations + X */}
                <View style={[styles.subHeader, { borderBottomColor: tokens.divider }]}>
                  <Pressable
                    testID="customizations-back-btn"
                    onPress={() => onChangeView('main')}
                    style={({ pressed }) => [
                      styles.backBtn,
                      {
                        borderRadius: Math.max(6, tokens.radius.control - 2),
                        backgroundColor: pressed ? tokens.trackBg : 'transparent',
                      },
                    ]}
                  >
                    <ChevronLeft size={14} color={tokens.palette.inkSubtle} strokeWidth={2.3} />
                    <Text style={[styles.backBtnText, { color: tokens.palette.ink }]}>
                      Customizations
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={onToggleOpen}
                    accessibilityLabel="Close customizations"
                    style={({ pressed }) => [
                      styles.closeIconBtn,
                      {
                        borderRadius: Math.max(6, tokens.radius.control - 2),
                        backgroundColor: pressed ? tokens.palette.errorBg : 'transparent',
                      },
                    ]}
                  >
                    <X size={14} color={tokens.palette.errorText} />
                  </Pressable>
                </View>

                {/* Theme: Auto | Light | Dark */}
                <View style={styles.rowBetween}>
                  <View style={styles.rowLabelWrap}>
                    {resolvedMapTheme === 'dark' ? (
                      <Moon size={14} color={tokens.palette.inkMuted} />
                    ) : (
                      <Sun size={14} color={tokens.palette.inkMuted} />
                    )}
                    <Text style={[styles.rowLabel, { color: tokens.palette.ink }]}>
                      Theme
                    </Text>
                  </View>
                  <SegmentedControl
                    tokens={tokens}
                    compact
                    value={mapThemePreference}
                    onChange={onChangeMapTheme}
                    options={[
                      {
                        value: 'system',
                        label: 'Auto',
                        icon: (c) => <Monitor size={11} color={c} />,
                      },
                      {
                        value: 'light',
                        label: 'Light',
                        icon: (c) => <Sun size={11} color={c} />,
                      },
                      {
                        value: 'dark',
                        label: 'Dark',
                        icon: (c) => <Moon size={11} color={c} />,
                      },
                    ]}
                  />
                </View>

                {/* Nested Settings Rows */}
                <View style={[styles.subList, { borderTopColor: tokens.divider }]}>
                  <DisclosureRow
                    tokens={tokens}
                    label="Theme & Activity Colors"
                    swatchColor={tokens.activeBg}
                    leading={<Palette size={14} color={tokens.palette.inkMuted} />}
                    onPress={onOpenInterfaceTheme}
                  />
                  <DisclosureRow
                    tokens={tokens}
                    label="Trail & Map Colors"
                    leading={<Route size={14} color={tokens.palette.inkMuted} />}
                    onPress={onOpenMapColors}
                  />
                  <DisclosureRow
                    tokens={tokens}
                    label="Account"
                    subtitle={`@${username || 'account'}`}
                    leading={
                      <View
                        style={[
                          styles.miniAvatar,
                          { backgroundColor: tokens.activeBg },
                        ]}
                      >
                        {safeAvatar ? (
                          <Image source={{ uri: safeAvatar }} style={styles.miniAvatarImg} />
                        ) : (
                          <Text
                            style={[
                              styles.miniAvatarInitial,
                              { color: tokens.activeFg },
                            ]}
                          >
                            {(username || 'U').slice(0, 1).toUpperCase()}
                          </Text>
                        )}
                      </View>
                    }
                    onPress={onOpenAccount}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.sectionStack}>
                {/* Location Beacon */}
                <View style={styles.beaconBlock}>
                  <Text style={[styles.microTitle, { color: tokens.palette.inkMuted }]}>
                    LOCATION BEACON
                  </Text>
                  <View style={styles.beaconRow}>
                    <Pressable
                      testID="controls-gps-toggle"
                      onPress={onToggleGps}
                      style={({ pressed }) => [
                        styles.gpsBtn,
                        {
                          borderRadius: tokens.radius.control,
                          borderWidth: tracking ? 1 : 0,
                          borderColor: tracking
                            ? tokens.palette.badgeSuccessBorder
                            : 'transparent',
                          backgroundColor: tracking
                            ? tokens.palette.badgeSuccessBg
                            : tokens.activeBg,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}
                    >
                      <Radio
                        size={14}
                        color={tracking ? tokens.palette.badgeSuccessText : tokens.activeFg}
                      />
                      <Text
                        style={[
                          styles.gpsBtnText,
                          {
                            color: tracking
                              ? tokens.palette.badgeSuccessText
                              : tokens.activeFg,
                          },
                        ]}
                      >
                        {tracking ? 'Stop GPS' : 'Share GPS'}
                      </Text>
                    </Pressable>

                    {hasSelfLocation && (
                      <Pressable
                        onPress={onCenterSelf}
                        accessibilityLabel="Center on my location"
                        style={({ pressed }) => [
                          styles.secondarySquareBtn,
                          {
                            borderRadius: tokens.radius.control,
                            borderColor: tokens.palette.border,
                            backgroundColor: tokens.rowBg,
                            opacity: pressed ? 0.78 : 1,
                          },
                        ]}
                      >
                        <LocateFixed size={14} color={tokens.palette.ink} />
                      </Pressable>
                    )}

                    <Pressable
                      disabled={pingBusy}
                      onPress={onSendPing}
                      style={({ pressed }) => [
                        styles.pingBtn,
                        {
                          borderRadius: tokens.radius.control,
                          borderColor: tokens.palette.border,
                          backgroundColor: tokens.rowBg,
                          opacity: pingBusy ? 0.55 : pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      {pingBusy ? (
                        <ActivityIndicator size="small" color={tokens.palette.ink} />
                      ) : null}
                      <Text style={[styles.pingBtnText, { color: tokens.palette.ink }]}>
                        Ping
                      </Text>
                    </Pressable>
                  </View>

                  {(queuedCount > 0 || statusHint) && (
                    <Text
                      numberOfLines={1}
                      style={[styles.statusMono, { color: tokens.palette.inkMuted }]}
                    >
                      {queuedCount > 0
                        ? `${queuedCount} offline ping${queuedCount === 1 ? '' : 's'} queued`
                        : statusHint}
                    </Text>
                  )}
                </View>

                {/* Zoom & Return North */}
                <View style={[styles.rowBetween, styles.topRule, { borderTopColor: tokens.divider }]}>
                  <View
                    style={[
                      styles.zoomGroup,
                      {
                        backgroundColor: tokens.trackBg,
                        borderRadius: tokens.radius.control,
                      },
                    ]}
                  >
                    <Pressable
                      onPress={() => onZoomStep(-1)}
                      accessibilityLabel="Zoom out"
                      style={({ pressed }) => [
                        styles.zoomBtn,
                        {
                          borderRadius: Math.max(4, tokens.radius.control - 2),
                          backgroundColor: pressed ? tokens.rowBg : 'transparent',
                        },
                      ]}
                    >
                      <Minus size={14} color={tokens.palette.ink} />
                    </Pressable>
                    <Pressable
                      onPress={() => onZoomStep(1)}
                      accessibilityLabel="Zoom in"
                      style={({ pressed }) => [
                        styles.zoomBtn,
                        {
                          borderRadius: Math.max(4, tokens.radius.control - 2),
                          backgroundColor: pressed ? tokens.rowBg : 'transparent',
                        },
                      ]}
                    >
                      <Plus size={14} color={tokens.palette.ink} />
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={onResetNorth}
                    accessibilityLabel="Reset map orientation to North"
                    style={({ pressed }) => [
                      styles.northBtn,
                      {
                        borderRadius: tokens.radius.control,
                        borderColor: tokens.palette.border,
                        backgroundColor: tokens.rowBg,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <CompassNeedleIcon bearingDeg={mapBearing} />
                    <Text style={[styles.northText, { color: tokens.palette.ink }]}>
                      North
                    </Text>
                  </Pressable>
                </View>

                {/* Day / Night */}
                <View style={[styles.rowBetween, styles.topRule, { borderTopColor: tokens.divider }]}>
                  <View style={styles.rowLabelWrap}>
                    <Moon size={14} color={tokens.palette.inkMuted} />
                    <Text style={[styles.rowLabel, { color: tokens.palette.ink }]}>
                      Day / Night
                    </Text>
                  </View>
                  <SwitchPill
                    tokens={tokens}
                    checked={showTerminator}
                    onToggle={onToggleTerminator}
                    accessibilityLabel="Toggle day and night solar terminator"
                  />
                </View>

                {/* Map Labels */}
                <View style={[styles.rowBetween, styles.topRule, { borderTopColor: tokens.divider }]}>
                  <Text style={[styles.rowLabel, { color: tokens.palette.ink }]}>
                    Labels
                  </Text>
                  <SegmentedControl
                    tokens={tokens}
                    compact
                    value={labelLanguage}
                    onChange={onChangeLabelLanguage}
                    options={[
                      { value: 'en', label: 'EN' },
                      { value: 'local', label: 'Local' },
                    ]}
                  />
                </View>

                {/* Progressive Disclosure: Customizations > */}
                <View style={[styles.topRule, { borderTopColor: tokens.divider }]}>
                  <DisclosureRow
                    testID="controls-customizations-row"
                    tokens={tokens}
                    label="Customizations"
                    highlighted
                    swatchColor={tokens.activeBg}
                    leading={<Palette size={14} color={tokens.palette.inkMuted} />}
                    onPress={() => onChangeView('customizations')}
                  />
                </View>
              </View>
            )}
            </AnimatedContentSwap>
          </ScrollView>
        </FloatingSurface>
      </AnimatedPresence>

      <FloatingIconButton
        testID="mobile-controls-trigger"
        tokens={tokens}
        active={open}
        liveDot={tracking}
        badgeCount={!open && queuedCount > 0 ? queuedCount : 0}
        onPress={onToggleOpen}
        accessibilityLabel="Map controls and GPS options"
        icon={
          open ? (
            <X size={16} color={tokens.isDark ? '#e11d48' : '#fb7185'} strokeWidth={2.2} />
          ) : (
            <SlidersHorizontal size={16} color={tokens.palette.ink} strokeWidth={2.1} />
          )
        }
      />
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    alignItems: 'flex-start',
    gap: 8,
  },
  popoverShell: {
    width: 276,
    maxWidth: 300,
  },
  popoverInnerFull: {
    width: '100%',
  },
  scroll: {
    maxHeight: 420,
  },
  popoverContent: {
    padding: 12,
  },
  sectionStack: {
    gap: 10,
  },
  beaconBlock: {
    gap: 6,
  },
  microTitle: {
    fontSize: 10,
    fontFamily: APP_FONTS.semibold,
    letterSpacing: 0.7,
  },
  beaconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gpsBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderCurve: 'continuous',
  },
  gpsBtnText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  secondarySquareBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  pingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    height: 34,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  pingBtnText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  statusMono: {
    fontSize: 10,
    fontFamily: APP_FONTS.mono,
    fontVariant: ['tabular-nums'],
  },
  topRule: {
    borderTopWidth: 1,
    paddingTop: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowLabel: {
    fontSize: 12,
    fontFamily: APP_FONTS.medium,
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    gap: 2,
    borderCurve: 'continuous',
  },
  zoomBtn: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  northBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 34,
    borderWidth: 1,
    paddingHorizontal: 10,
    borderCurve: 'continuous',
  },
  northText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 4,
    paddingVertical: 3,
    marginLeft: -4,
    borderCurve: 'continuous',
  },
  backBtnText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  closeIconBtn: {
    padding: 4,
    borderCurve: 'continuous',
  },
  subList: {
    borderTopWidth: 1,
    paddingTop: 8,
    gap: 2,
  },
  miniAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  miniAvatarImg: {
    width: '100%',
    height: '100%',
  },
  miniAvatarInitial: {
    fontSize: 9,
    fontFamily: APP_FONTS.bold,
  },
});
