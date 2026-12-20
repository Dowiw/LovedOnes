import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  MessageSquare,
  PanelLeft,
  Plus,
  QrCode,
  Video,
  X,
} from 'lucide-react-native';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';
import { AnimatedPresence } from '../ui/motion';
import { SegmentedControl } from '../ui/segmented-control';
import type { TopCapsuleGroupItem } from './top-map-capsule';

export interface MobileMessengerFocusViewProps {
  tokens: MobileUiTokens;
  topInset: number;
  bottomDockAllowance: number;
  groups: readonly TopCapsuleGroupItem[];
  activeGroup: TopCapsuleGroupItem | null;
  visibleMemberCount: number;
  mediaCount: number;
  chatFilter: 'all' | 'media';
  onChangeChatFilter: (next: 'all' | 'media') => void;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (name: string) => Promise<void>;
  onOpenJoinQr: () => void;
  onOpenShareVideo: () => void;
  onBackToMap: () => void;
  children: React.ReactNode;
}

/**
 * Direct mobile port of web's `MessengerFocusView.tsx`:
 * Full-focus group chat above the bottom mode dock, with slide-over group rail,
 * All/Media filter, and share video shortcut.
 */
export function MobileMessengerFocusView({
  tokens,
  topInset,
  bottomDockAllowance,
  groups,
  activeGroup,
  visibleMemberCount,
  mediaCount,
  chatFilter,
  onChangeChatFilter,
  onSelectGroup,
  onCreateGroup,
  onOpenJoinQr,
  onOpenShareVideo,
  onBackToMap,
  children,
}: MobileMessengerFocusViewProps) {
  const [railOpen, setRailOpen] = useState(false);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [creating, setCreating] = useState(false);

  async function handleCreate() {
    const trimmed = draftName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      await onCreateGroup(trimmed);
      setDraftName('');
      setShowNewGroup(false);
      setRailOpen(false);
    } finally {
      setCreating(false);
    }
  }

  return (
    <View
      testID="messenger-focus-view"
      style={[
        styles.root,
        {
          backgroundColor: tokens.palette.canvas,
          paddingTop: topInset,
          paddingBottom: bottomDockAllowance,
        },
      ]}
    >
      {/* Top Focus Header */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: tokens.floatingBg,
            borderBottomColor: tokens.divider,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <Pressable
            testID="messenger-rail-toggle"
            onPress={() => setRailOpen((v) => !v)}
            accessibilityLabel="Toggle groups sidebar"
            style={({ pressed }) => [
              styles.headerIconBtn,
              {
                borderRadius: tokens.radius.control,
                backgroundColor: railOpen
                  ? tokens.activeBg
                  : pressed
                    ? tokens.trackBg
                    : 'transparent',
              },
            ]}
          >
            <PanelLeft
              size={16}
              color={railOpen ? tokens.activeFg : tokens.palette.ink}
            />
          </Pressable>

          <View style={styles.headerMeta}>
            <Text
              numberOfLines={1}
              style={[styles.groupTitle, { color: tokens.palette.ink }]}
            >
              {activeGroup?.name ?? 'Group Chat'}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.groupSub, { color: tokens.palette.inkMuted }]}
            >
              {activeGroup
                ? `${visibleMemberCount} on map · ${activeGroup.myPrivacy}`
                : 'Select a group'}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {activeGroup && activeGroup.myRole !== 'SPECTATOR' && (
            <Pressable
              onPress={onOpenShareVideo}
              accessibilityLabel="Share location video moment"
              style={({ pressed }) => [
                styles.headerIconBtn,
                {
                  borderRadius: tokens.radius.control,
                  backgroundColor: pressed ? tokens.trackBg : 'transparent',
                },
              ]}
            >
              <Video size={16} color={tokens.palette.inkSubtle} />
            </Pressable>
          )}
          <Pressable
            testID="messenger-back-map-btn"
            onPress={onBackToMap}
            accessibilityLabel="Back to map"
            style={({ pressed }) => [
              styles.headerIconBtn,
              {
                borderRadius: tokens.radius.control,
                backgroundColor: pressed ? tokens.palette.errorBg : 'transparent',
              },
            ]}
          >
            <X size={16} color={tokens.palette.errorText} />
          </Pressable>
        </View>
      </View>

      {/* Filter Strip: All | Media (N) */}
      <View
        style={[
          styles.filterBar,
          {
            backgroundColor: tokens.floatingBg,
            borderBottomColor: tokens.divider,
          },
        ]}
      >
        <SegmentedControl
          tokens={tokens}
          compact
          value={chatFilter}
          onChange={onChangeChatFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'media', label: `Media (${mediaCount})` },
          ]}
        />
      </View>

      {/* Main Chat Body */}
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? topInset : 0}
      >
        {children}
      </KeyboardAvoidingView>

      {/* Collapsible Mobile Group Rail Drawer */}
      <AnimatedPresence
        visible={railOpen}
        variant="fade"
        reducedMotion={tokens.reducedMotion}
        enterDurationMs={200}
        exitDurationMs={160}
        style={styles.railOverlay}
      >
        <AnimatedPresence
          visible={railOpen}
          variant="slide-left"
          reducedMotion={tokens.reducedMotion}
          enterDurationMs={240}
          exitDurationMs={170}
          style={[
            styles.railCard,
            {
              backgroundColor: tokens.palette.surface,
              borderRightColor: tokens.palette.border,
              paddingTop: topInset,
              paddingBottom: bottomDockAllowance,
            },
          ]}
        >
            <View style={[styles.railHeader, { borderBottomColor: tokens.divider }]}>
              <View style={styles.railTitleRow}>
                <MessageSquare size={15} color={tokens.palette.ink} />
                <Text style={[styles.railTitle, { color: tokens.palette.ink }]}>
                  Groups
                </Text>
                <View style={[styles.railCount, { backgroundColor: tokens.trackBg }]}>
                  <Text style={[styles.railCountText, { color: tokens.palette.inkSubtle }]}>
                    {groups.length}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setRailOpen(false)}
                accessibilityLabel="Close groups drawer"
                style={({ pressed }) => [
                  styles.headerIconBtn,
                  {
                    borderRadius: tokens.radius.control,
                    backgroundColor: pressed ? tokens.palette.errorBg : 'transparent',
                  },
                ]}
              >
                <X size={15} color={tokens.palette.errorText} />
              </Pressable>
            </View>

            <View style={styles.railQuickActions}>
              <Pressable
                onPress={() => {
                  setRailOpen(false);
                  onOpenJoinQr();
                }}
                style={[
                  styles.railMiniBtn,
                  {
                    borderColor: tokens.palette.border,
                    backgroundColor: tokens.rowBg,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              >
                <QrCode size={13} color={tokens.palette.ink} />
                <Text style={[styles.railMiniBtnText, { color: tokens.palette.ink }]}>
                  Join QR
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setShowNewGroup((v) => !v)}
                style={[
                  styles.railMiniBtn,
                  {
                    borderColor: 'transparent',
                    backgroundColor: tokens.trackBg,
                    borderRadius: tokens.radius.control,
                  },
                ]}
              >
                <Plus size={13} color={tokens.palette.inkSubtle} />
                <Text style={[styles.railMiniBtnText, { color: tokens.palette.inkSubtle }]}>
                  New
                </Text>
              </Pressable>
            </View>

            {showNewGroup && (
              <View style={styles.railNewGroupRow}>
                <TextInput
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder="Group name"
                  placeholderTextColor={tokens.palette.placeholder}
                  onSubmitEditing={() => void handleCreate()}
                  style={[
                    styles.railInput,
                    {
                      color: tokens.palette.ink,
                      borderColor: tokens.palette.border,
                      backgroundColor: tokens.rowBg,
                      borderRadius: tokens.radius.control,
                    },
                  ]}
                />
                <Pressable
                  disabled={!draftName.trim() || creating}
                  onPress={() => void handleCreate()}
                  style={[
                    styles.railCreateBtn,
                    {
                      backgroundColor: tokens.activeBg,
                      borderRadius: tokens.radius.control,
                      opacity: !draftName.trim() || creating ? 0.45 : 1,
                    },
                  ]}
                >
                  {creating ? (
                    <ActivityIndicator size="small" color={tokens.activeFg} />
                  ) : (
                    <Text style={[styles.railCreateText, { color: tokens.activeFg }]}>
                      Add
                    </Text>
                  )}
                </Pressable>
              </View>
            )}

            <ScrollView
              contentContainerStyle={styles.railList}
              keyboardShouldPersistTaps="handled"
            >
              {groups.map((grp) => {
                const active = grp.id === activeGroup?.id;
                return (
                  <Pressable
                    key={grp.id}
                    onPress={() => {
                      onSelectGroup(grp.id);
                      setRailOpen(false);
                    }}
                    style={[
                      styles.railItem,
                      {
                        borderRadius: tokens.radius.control,
                        backgroundColor: active ? tokens.activeBg : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.railItemName,
                        { color: active ? tokens.activeFg : tokens.palette.ink },
                      ]}
                    >
                      {grp.name}
                    </Text>
                    <Text
                      style={[
                        styles.railItemMeta,
                        {
                          color: active
                            ? tokens.isDark
                              ? 'rgba(9,9,11,0.7)'
                              : 'rgba(255,255,255,0.75)'
                            : tokens.palette.inkMuted,
                        },
                      ]}
                    >
                      {grp.myPrivacy}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
        </AnimatedPresence>

        <Pressable
          style={styles.railScrim}
          onPress={() => setRailOpen(false)}
        />
      </AnimatedPresence>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 22,
  },
  flexOne: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerMeta: {
    flex: 1,
    minWidth: 0,
  },
  groupTitle: {
    fontSize: 14,
    fontFamily: APP_FONTS.bold,
    letterSpacing: -0.2,
  },
  groupSub: {
    fontSize: 10,
    fontFamily: APP_FONTS.regular,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerIconBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  railOverlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    zIndex: 30,
  },
  railCard: {
    width: 264,
    height: '100%',
    borderRightWidth: 1,
  },
  railScrim: {
    flex: 1,
    backgroundColor: 'rgba(9, 9, 11, 0.35)',
  },
  railHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  railTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  railTitle: {
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
  },
  railCount: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  railCountText: {
    fontSize: 10,
    fontFamily: APP_FONTS.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
  railQuickActions: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  railMiniBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  railMiniBtnText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  railNewGroupRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  railInput: {
    flex: 1,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
    fontSize: 12,
    borderCurve: 'continuous',
  },
  railCreateBtn: {
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  railCreateText: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  railList: {
    padding: 10,
    gap: 4,
  },
  railItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderCurve: 'continuous',
  },
  railItemName: {
    fontSize: 12,
    fontFamily: APP_FONTS.semibold,
    flex: 1,
  },
  railItemMeta: {
    fontSize: 10,
    fontFamily: APP_FONTS.semibold,
  },
});
