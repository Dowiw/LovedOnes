import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Link2,
  LogOut,
  MapPin,
  Menu,
  Navigation,
  Plus,
  QrCode,
  RefreshCw,
  Shield,
  User,
  Users,
  X,
} from 'lucide-react-native';
import { isSafeAvatarUrl, type GroupRole, type PrivacyMode } from '@loved-ones/shared';
import { FloatingSurface } from '../ui/floating-surface';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';
import { AnimatedPresence } from '../ui/motion';

export interface TopCapsuleGroupItem {
  id: string;
  name: string;
  myRole?: GroupRole;
  myPrivacy: PrivacyMode;
}

export interface TopMapCapsuleProps {
  tokens: MobileUiTokens;
  activeGroup: TopCapsuleGroupItem | null;
  groups: readonly TopCapsuleGroupItem[];
  groupPopoverOpen: boolean;
  menuOpen: boolean;
  privacySavingMode: PrivacyMode | null;
  pickingPlaceCoords?: boolean;
  pickingVideoCoords?: boolean;
  username: string;
  email?: string;
  serverHostLabel: string;
  avatarUrl?: string | null;
  offlineCacheLabel: string;
  shareLinksLabel: string;
  permissionLabel: string;
  appVersionLabel: string;
  appVersionMono?: boolean;
  updateCheckState?: 'idle' | 'checking' | 'latest' | 'behind' | 'error';
  feedbackMessage?: string | null;
  onCancelPicking?: () => void;
  onToggleGroupPopover: () => void;
  onToggleMenu: () => void;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (name: string) => Promise<void>;
  onChangePrivacy: (mode: PrivacyMode) => void;
  onOpenJoinQr: () => void;
  onOpenOfflineMaps: () => void;
  onOpenShareLinks: () => void;
  onOpenLocationPermission: () => void;
  onOpenAccount: () => void;
  onCheckUpdates: () => void;
  onSignOut: () => void;
}

/**
 * Direct mobile port of web's Top-Left Calm Capsule & Progressive Disclosure Popovers
 * (`Group Switcher + Privacy` and `Workspace Menu`).
 */
export const TopMapCapsule = React.memo(function TopMapCapsule({
  tokens,
  activeGroup,
  groups,
  groupPopoverOpen,
  menuOpen,
  privacySavingMode,
  pickingPlaceCoords = false,
  pickingVideoCoords = false,
  username,
  email,
  serverHostLabel,
  avatarUrl,
  offlineCacheLabel,
  shareLinksLabel,
  permissionLabel,
  appVersionLabel,
  appVersionMono = false,
  updateCheckState = 'idle',
  feedbackMessage,
  onCancelPicking,
  onToggleGroupPopover,
  onToggleMenu,
  onSelectGroup,
  onCreateGroup,
  onChangePrivacy,
  onOpenJoinQr,
  onOpenOfflineMaps,
  onOpenShareLinks,
  onOpenLocationPermission,
  onOpenAccount,
  onCheckUpdates,
  onSignOut,
}: TopMapCapsuleProps) {
  const [showNewGroupForm, setShowNewGroupForm] = useState(false);
  const [draftGroupName, setDraftGroupName] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (updateCheckState !== 'checking') {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [updateCheckState, spinAnim]);

  const updateSpinRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const safeAvatar = isSafeAvatarUrl(avatarUrl ?? null) ? avatarUrl! : null;

  async function handleSubmitNewGroup() {
    const trimmed = draftGroupName.trim();
    if (!trimmed || creatingGroup) return;
    setCreatingGroup(true);
    try {
      await onCreateGroup(trimmed);
      setDraftGroupName('');
      setShowNewGroupForm(false);
    } finally {
      setCreatingGroup(false);
    }
  }

  if (pickingPlaceCoords || pickingVideoCoords) {
    return (
      <FloatingSurface tokens={tokens} contentStyle={styles.pickingRow}>
        <MapPin size={15} color={tokens.activeBg} strokeWidth={2.2} />
        <Text
          numberOfLines={1}
          style={[styles.pickingLabel, { color: tokens.palette.ink }]}
        >
          {pickingVideoCoords
            ? 'Tap map to pick video location'
            : 'Tap map to set place center'}
        </Text>
        <Pressable
          onPress={onCancelPicking}
          style={({ pressed }) => [
            styles.pickingCancelBtn,
            {
              backgroundColor: tokens.trackBg,
              borderRadius: tokens.radius.control,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <X size={13} color={tokens.palette.errorText} />
          <Text style={[styles.pickingCancelText, { color: tokens.palette.ink }]}>
            Cancel
          </Text>
        </Pressable>
      </FloatingSurface>
    );
  }

  return (
    <View style={styles.root} pointerEvents="box-none">
      {/* Compact Floating Capsule */}
      <FloatingSurface
        tokens={tokens}
        testID="top-map-capsule"
        style={styles.capsuleShell}
        contentStyle={styles.capsuleRow}
      >
        <Pressable
          testID="capsule-group-trigger"
          onPress={onToggleGroupPopover}
          accessibilityRole="button"
          accessibilityLabel="Switch active group or privacy mode"
          accessibilityState={{ expanded: groupPopoverOpen }}
          style={({ pressed }) => [
            styles.groupTrigger,
            {
              borderRadius: tokens.radius.control,
              backgroundColor: groupPopoverOpen
                ? tokens.trackBg
                : pressed
                  ? tokens.rowBg
                  : 'transparent',
            },
          ]}
        >
          <View
            style={[
              styles.pinBadge,
              {
                backgroundColor: tokens.activeBg,
                borderRadius: tokens.radius.control,
              },
            ]}
          >
            <MapPin size={14} color={tokens.activeFg} strokeWidth={2.3} />
          </View>

          <View style={styles.groupMeta}>
            <Text
              numberOfLines={1}
              style={[styles.groupName, { color: tokens.palette.ink }]}
            >
              {activeGroup?.name ?? 'LovedOnes'}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.privacySub, { color: tokens.palette.inkMuted }]}
            >
              {activeGroup ? activeGroup.myPrivacy : 'Select or join group'}
            </Text>
          </View>

          <View
            style={{
              transform: [{ rotate: groupPopoverOpen ? '180deg' : '0deg' }],
            }}
          >
            <ChevronDown
              size={14}
              color={groupPopoverOpen ? tokens.palette.ink : tokens.palette.inkMuted}
              strokeWidth={2.2}
            />
          </View>
        </Pressable>

        <View style={styles.rightActions}>
          <Pressable
            testID="capsule-menu-btn"
            onPress={onToggleMenu}
            accessibilityRole="button"
            accessibilityLabel="Workspace menu"
            accessibilityState={{ expanded: menuOpen }}
            style={({ pressed }) => [
              styles.capsuleIconBtn,
              {
                borderRadius: tokens.radius.control,
                backgroundColor: menuOpen
                  ? tokens.activeBg
                  : pressed
                    ? tokens.trackBg
                    : 'transparent',
              },
            ]}
          >
            {menuOpen ? (
              <X size={16} color={tokens.isDark ? '#e11d48' : '#fb7185'} strokeWidth={2.2} />
            ) : (
              <Menu size={16} color={tokens.palette.inkSubtle} strokeWidth={2.1} />
            )}
          </Pressable>
        </View>
      </FloatingSurface>

      {/* Group Switcher & Privacy Popover */}
      <AnimatedPresence
        visible={groupPopoverOpen}
        variant="float-down"
        reducedMotion={tokens.reducedMotion}
        style={styles.popoverShell}
      >
        <FloatingSurface
          tokens={tokens}
          elevated
          testID="group-switcher-popover"
          style={styles.popoverInnerFull}
          contentStyle={styles.popoverContent}
        >
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionTitleWrap}>
              <Users size={13} color={tokens.palette.inkMuted} strokeWidth={2.2} />
              <Text style={[styles.sectionHeaderLabel, { color: tokens.palette.inkMuted }]}>
                GROUPS ({groups.length})
              </Text>
            </View>
            <View style={styles.sectionActionsRow}>
              <Pressable
                onPress={onOpenJoinQr}
                style={({ pressed }) => [
                  styles.miniActionBtn,
                  {
                    borderColor: tokens.palette.border,
                    backgroundColor: tokens.rowBg,
                    borderRadius: Math.max(6, tokens.radius.control - 2),
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <QrCode size={12} color={tokens.palette.ink} strokeWidth={2.1} />
                <Text style={[styles.miniActionText, { color: tokens.palette.ink }]}>
                  Join QR
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setShowNewGroupForm((v) => !v)}
                style={({ pressed }) => [
                  styles.miniActionBtn,
                  {
                    borderColor: 'transparent',
                    backgroundColor: tokens.trackBg,
                    borderRadius: Math.max(6, tokens.radius.control - 2),
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Plus size={12} color={tokens.palette.inkSubtle} strokeWidth={2.3} />
                <Text style={[styles.miniActionText, { color: tokens.palette.inkSubtle }]}>
                  New
                </Text>
              </Pressable>
            </View>
          </View>

          {showNewGroupForm && (
            <View style={styles.newGroupRow}>
              <TextInput
                value={draftGroupName}
                onChangeText={setDraftGroupName}
                placeholder="New group name"
                placeholderTextColor={tokens.palette.placeholder}
                returnKeyType="done"
                onSubmitEditing={() => void handleSubmitNewGroup()}
                style={[
                  styles.newGroupInput,
                  {
                    color: tokens.palette.ink,
                    borderColor: tokens.palette.border,
                    backgroundColor: tokens.rowBg,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              />
              <Pressable
                disabled={!draftGroupName.trim() || creatingGroup}
                onPress={() => void handleSubmitNewGroup()}
                style={({ pressed }) => [
                  styles.newGroupSubmitBtn,
                  {
                    backgroundColor: tokens.activeBg,
                    borderRadius: tokens.radius.control,
                    opacity: !draftGroupName.trim() || creatingGroup ? 0.45 : pressed ? 0.85 : 1,
                  },
                ]}
              >
                {creatingGroup ? (
                  <ActivityIndicator size="small" color={tokens.activeFg} />
                ) : (
                  <Text style={[styles.newGroupSubmitText, { color: tokens.activeFg }]}>
                    Create
                  </Text>
                )}
              </Pressable>
            </View>
          )}

          <View style={styles.groupChipsWrap}>
            {groups.map((grp) => {
              const active = activeGroup?.id === grp.id;
              return (
                <Pressable
                  key={grp.id}
                  onPress={() => onSelectGroup(grp.id)}
                  style={({ pressed }) => [
                    styles.groupChip,
                    {
                      borderRadius: tokens.radius.control,
                      backgroundColor: active ? tokens.activeBg : tokens.trackBg,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.groupChipText,
                      { color: active ? tokens.activeFg : tokens.palette.inkSubtle },
                    ]}
                  >
                    {grp.name}
                  </Text>
                </Pressable>
              );
            })}
            {groups.length === 0 && (
              <View style={styles.emptyGroupsBox}>
                <Text style={[styles.emptyGroupsText, { color: tokens.palette.inkMuted }]}>
                  Not in a group yet. Scan an invite QR code or create one.
                </Text>
                <Pressable
                  onPress={onOpenJoinQr}
                  style={[
                    styles.emptyJoinBtn,
                    {
                      backgroundColor: tokens.activeBg,
                      borderRadius: tokens.radius.control,
                    },
                  ]}
                >
                  <QrCode size={14} color={tokens.activeFg} />
                  <Text style={[styles.emptyJoinText, { color: tokens.activeFg }]}>
                    Join via QR Code
                  </Text>
                </Pressable>
              </View>
            )}
          </View>

          {activeGroup && (
            <View style={[styles.privacySection, { borderTopColor: tokens.divider }]}>
              <View style={styles.sectionTitleWrap}>
                <Shield size={12} color={tokens.palette.inkMuted} strokeWidth={2.2} />
                <Text style={[styles.sectionHeaderLabel, { color: tokens.palette.inkMuted }]}>
                  SHARING PRIVACY · {activeGroup.name.toUpperCase()}
                </Text>
              </View>
              <View
                style={[
                  styles.privacyTrack,
                  {
                    backgroundColor: tokens.trackBg,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              >
                {(['EXACT', 'FUZZED', 'GHOST'] as PrivacyMode[]).map((mode) => {
                  const saving = privacySavingMode === mode;
                  const active = activeGroup.myPrivacy === mode || saving;
                  return (
                    <Pressable
                      key={mode}
                      disabled={Boolean(privacySavingMode)}
                      onPress={() => onChangePrivacy(mode)}
                      style={[
                        styles.privacySegBtn,
                        {
                          borderRadius: Math.max(4, tokens.radius.control - 2),
                          backgroundColor: active ? tokens.activeBg : 'transparent',
                        },
                      ]}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color={tokens.activeFg} />
                      ) : (
                        <Text
                          style={[
                            styles.privacySegText,
                            { color: active ? tokens.activeFg : tokens.palette.inkSubtle },
                          ]}
                        >
                          {mode}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </FloatingSurface>
      </AnimatedPresence>

      {/* Workspace Menu Popover */}
      <AnimatedPresence
        visible={menuOpen}
        variant="float-down"
        reducedMotion={tokens.reducedMotion}
        style={styles.popoverShell}
      >
        <FloatingSurface
          tokens={tokens}
          elevated
          testID="workspace-menu-popover"
          style={styles.popoverInnerFull}
        >
          <ScrollView
            style={styles.menuScroll}
            contentContainerStyle={styles.popoverContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Identity Header */}
            <Pressable
              onPress={onOpenAccount}
              style={({ pressed }) => [
                styles.identityRow,
                {
                  borderBottomColor: tokens.divider,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.avatarBadge,
                  { backgroundColor: tokens.activeBg },
                ]}
              >
                {safeAvatar ? (
                  <Image source={{ uri: safeAvatar }} style={styles.avatarImg} />
                ) : (
                  <Text style={[styles.avatarInitial, { color: tokens.activeFg }]}>
                    {(username || 'U').slice(0, 1).toUpperCase()}
                  </Text>
                )}
              </View>
              <View style={styles.identityMeta}>
                <Text
                  numberOfLines={1}
                  style={[styles.identityName, { color: tokens.palette.ink }]}
                >
                  @{username || 'account'}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.identitySub, { color: tokens.palette.inkMuted }]}
                >
                  {email ? `${email} · ${serverHostLabel}` : serverHostLabel}
                </Text>
              </View>
              <ChevronRight size={14} color={tokens.palette.inkMuted} />
            </Pressable>

            {feedbackMessage ? (
              <View
                style={[
                  styles.feedbackPill,
                  {
                    backgroundColor:
                      updateCheckState === 'latest'
                        ? tokens.isDark
                          ? 'rgba(16, 185, 129, 0.14)'
                          : '#ecfdf5'
                        : tokens.rowBg,
                    borderColor:
                      updateCheckState === 'latest'
                        ? tokens.isDark
                          ? 'rgba(52, 211, 153, 0.34)'
                          : '#a7f3d0'
                        : tokens.palette.border,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              >
                <View style={styles.feedbackRow}>
                  {updateCheckState === 'latest' ? (
                    <Check
                      size={13}
                      color={tokens.isDark ? '#34d399' : '#059669'}
                      strokeWidth={1.8}
                    />
                  ) : null}
                  <Text
                    selectable
                    style={[
                      styles.feedbackText,
                      {
                        color:
                          updateCheckState === 'latest'
                            ? tokens.isDark
                              ? '#6ee7b7'
                              : '#065f46'
                            : tokens.palette.inkSubtle,
                        fontFamily:
                          updateCheckState === 'behind' ? APP_FONTS.mono : APP_FONTS.regular,
                      },
                    ]}
                  >
                    {feedbackMessage}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Workspace Actions */}
            <View style={styles.menuList}>
              <MenuActionRow
                tokens={tokens}
                icon={<Download size={14} color={tokens.palette.inkMuted} />}
                label="Offline Maps"
                value={offlineCacheLabel}
                onPress={onOpenOfflineMaps}
              />
              <MenuActionRow
                tokens={tokens}
                icon={<Link2 size={14} color={tokens.palette.inkMuted} />}
                label="Guest Share Links"
                value={shareLinksLabel}
                onPress={onOpenShareLinks}
              />
              <MenuActionRow
                tokens={tokens}
                icon={<Navigation size={14} color={tokens.palette.inkMuted} />}
                label="Location Permission"
                value={permissionLabel}
                onPress={onOpenLocationPermission}
              />
              <MenuActionRow
                tokens={tokens}
                icon={<User size={14} color={tokens.palette.inkMuted} />}
                label="Account & Security"
                onPress={onOpenAccount}
              />
              <MenuActionRow
                tokens={tokens}
                icon={
                  <Animated.View
                    style={
                      updateCheckState === 'checking'
                        ? { transform: [{ rotate: updateSpinRotate }] }
                        : undefined
                    }
                  >
                    <RefreshCw size={14} color={tokens.palette.inkMuted} />
                  </Animated.View>
                }
                label="App Updates"
                value={
                  updateCheckState === 'checking'
                    ? 'Checking…'
                    : updateCheckState === 'latest'
                      ? undefined
                      : appVersionLabel
                }
                valueTrailing={
                  updateCheckState === 'latest' ? (
                    <Check
                      size={14}
                      color={tokens.isDark ? '#34d399' : '#059669'}
                      strokeWidth={1.8}
                    />
                  ) : undefined
                }
                valueMono={appVersionMono && updateCheckState === 'behind'}
                onPress={onCheckUpdates}
              />
            </View>

            <View style={[styles.signOutWrap, { borderTopColor: tokens.divider }]}>
              <Pressable
                onPress={onSignOut}
                style={({ pressed }) => [
                  styles.signOutBtn,
                  {
                    borderRadius: tokens.radius.control,
                    backgroundColor: pressed ? tokens.palette.errorBg : 'transparent',
                  },
                ]}
              >
                <LogOut size={14} color={tokens.palette.errorText} />
                <Text style={[styles.signOutText, { color: tokens.palette.errorText }]}>
                  Sign Out
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </FloatingSurface>
      </AnimatedPresence>
    </View>
  );
});

function MenuActionRow({
  tokens,
  icon,
  label,
  value,
  valueMono = false,
  valueTrailing,
  onPress,
}: {
  tokens: MobileUiTokens;
  icon: React.ReactNode;
  label: string;
  value?: string;
  valueMono?: boolean;
  valueTrailing?: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        {
          borderRadius: tokens.radius.control,
          backgroundColor: pressed ? tokens.trackBg : 'transparent',
        },
      ]}
    >
      <View style={styles.menuRowLeft}>
        <View style={styles.iconSlot}>{icon}</View>
        <Text numberOfLines={1} style={[styles.menuRowLabel, { color: tokens.palette.ink }]}>
          {label}
        </Text>
      </View>
      <View style={styles.menuRowRight}>
        {value ? (
          <Text
            numberOfLines={1}
            style={[
              styles.menuRowValue,
              {
                color: tokens.palette.inkMuted,
                fontFamily: valueMono ? APP_FONTS.mono : APP_FONTS.regular,
              },
            ]}
          >
            {value}
          </Text>
        ) : null}
        {valueTrailing}
        <View style={styles.iconSlot}>
          <ChevronRight size={14} color={tokens.palette.inkMuted} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    alignSelf: 'flex-start',
    maxWidth: 320,
    width: '100%',
    gap: 8,
  },
  capsuleShell: {
    alignSelf: 'flex-start',
    maxWidth: 276,
  },
  capsuleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    padding: 6,
  },
  groupTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
    flexShrink: 1,
    minWidth: 0,
    borderCurve: 'continuous',
  },
  pinBadge: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    borderCurve: 'continuous',
  },
  groupMeta: {
    flexShrink: 1,
    minWidth: 0,
  },
  groupName: {
    fontSize: 12,
    fontFamily: APP_FONTS.bold,
    letterSpacing: -0.2,
  },
  privacySub: {
    fontSize: 10,
    fontFamily: APP_FONTS.medium,
    marginTop: 1,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  capsuleIconBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  pickingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  pickingLabel: {
    flex: 1,
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  pickingCancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderCurve: 'continuous',
  },
  pickingCancelText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  popoverShell: {
    width: '100%',
    maxWidth: 304,
  },
  popoverInnerFull: {
    width: '100%',
  },
  menuScroll: {
    maxHeight: 420,
  },
  popoverContent: {
    padding: 12,
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  sectionHeaderLabel: {
    fontSize: 10,
    fontFamily: APP_FONTS.semibold,
    letterSpacing: 0.6,
  },
  sectionActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  miniActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  miniActionText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  newGroupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newGroupInput: {
    flex: 1,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 12,
    borderCurve: 'continuous',
  },
  newGroupSubmitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  newGroupSubmitText: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  groupChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  groupChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: '100%',
    borderCurve: 'continuous',
  },
  groupChipText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  emptyGroupsBox: {
    width: '100%',
    gap: 8,
  },
  emptyGroupsText: {
    fontSize: 12,
    lineHeight: 16,
  },
  emptyJoinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderCurve: 'continuous',
  },
  emptyJoinText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
  privacySection: {
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 8,
  },
  privacyTrack: {
    flexDirection: 'row',
    padding: 2,
    gap: 2,
    borderCurve: 'continuous',
  },
  privacySegBtn: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  privacySegText: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  avatarBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  avatarInitial: {
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
  },
  identityMeta: {
    flex: 1,
    minWidth: 0,
  },
  identityName: {
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
  },
  identitySub: {
    fontSize: 10,
    fontFamily: APP_FONTS.regular,
    marginTop: 1,
  },
  feedbackPill: {
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderCurve: 'continuous',
  },
  feedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  feedbackText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: APP_FONTS.regular,
  },
  menuList: {
    gap: 2,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderCurve: 'continuous',
  },
  menuRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  menuRowLabel: {
    flexShrink: 1,
    fontSize: 12,
    fontFamily: APP_FONTS.medium,
  },
  menuRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '52%',
  },
  menuRowValue: {
    flexShrink: 1,
    fontSize: 11,
    textAlign: 'right',
    fontFamily: APP_FONTS.regular,
  },
  iconSlot: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutWrap: {
    borderTopWidth: 1,
    paddingTop: 8,
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderCurve: 'continuous',
  },
  signOutText: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
  },
});
