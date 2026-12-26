import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Bell,
  MapPin,
  Users,
  X,
} from 'lucide-react-native';
import { FloatingSurface } from '../ui/floating-surface';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';
import { AnimatedContentSwap, AnimatedPresence } from '../ui/motion';
import { SegmentedControl } from '../ui/segmented-control';

export type MobileInspectorTab = 'people' | 'places' | 'requests';

export interface GroupInspectorSheetProps {
  tokens: MobileUiTokens;
  open: boolean;
  activeTab: MobileInspectorTab;
  groupName: string;
  pendingRequestCount: number;
  bottomOffset: number;
  maxHeight: number;
  onChangeTab: (tab: MobileInspectorTab) => void;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Direct mobile port of web's Floating Tabbed Inspector (`People | Places | Alerts`),
 * triggered by the bottom-right `PanelRight` toggle button.
 */
export const GroupInspectorSheet = React.memo(function GroupInspectorSheet({
  tokens,
  open,
  activeTab,
  groupName,
  pendingRequestCount,
  bottomOffset,
  maxHeight,
  onChangeTab,
  onClose,
  children,
}: GroupInspectorSheetProps) {
  return (
    <AnimatedPresence
      visible={open}
      variant="sheet"
      reducedMotion={tokens.reducedMotion}
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: bottomOffset }]}
    >
      <FloatingSurface
        tokens={tokens}
        elevated
        testID="group-inspector-sheet"
        style={[styles.sheet, { maxHeight }]}
        contentStyle={styles.sheetInner}
      >
        {/* Header Bar */}
        <View style={[styles.headerRow, { borderBottomColor: tokens.divider }]}>
          <View style={styles.titleBlock}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: tokens.palette.ink }]}
            >
              {groupName || 'Inspector'}
            </Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              testID="inspector-close-btn"
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close inspector"
              style={({ pressed }) => [
                styles.iconActionBtn,
                {
                  borderRadius: tokens.radius.control,
                  backgroundColor: pressed ? tokens.palette.errorBg : 'transparent',
                },
              ]}
            >
              <X size={15} color={tokens.palette.errorText} />
            </Pressable>
          </View>
        </View>

        {/* 3-Tab Segmented Bar: People | Places | Alerts */}
        <View style={styles.tabBarWrap}>
          <SegmentedControl
            tokens={tokens}
            fullWidth
            compact
            value={activeTab}
            onChange={onChangeTab}
            options={[
              {
                value: 'people',
                label: 'People',
                icon: (c) => <Users size={11} color={c} />,
              },
              {
                value: 'places',
                label: 'Places',
                icon: (c) => <MapPin size={11} color={c} />,
              },
              {
                value: 'requests',
                label: 'Alerts',
                badgeCount: activeTab !== 'requests' ? pendingRequestCount : 0,
                icon: (c) => <Bell size={11} color={c} />,
              },
            ]}
          />
        </View>

        {/* Tab Body */}
        <AnimatedContentSwap
          swapKey={activeTab}
          reducedMotion={tokens.reducedMotion}
          style={styles.body}
        >
          {children}
        </AnimatedContentSwap>
      </FloatingSurface>
    </AnimatedPresence>
  );
});

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 25,
  },
  sheet: {
    width: '100%',
  },
  sheetInner: {
    width: '100%',
    flexShrink: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 13,
    fontFamily: APP_FONTS.bold,
    letterSpacing: -0.2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconActionBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  tabBarWrap: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 6,
  },
  body: {
    flexShrink: 1,
  },
});
