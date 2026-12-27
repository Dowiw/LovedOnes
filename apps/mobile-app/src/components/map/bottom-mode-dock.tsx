import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Layers, MapPin, Maximize2, MessageSquare, Route } from 'lucide-react-native';
import { FloatingSurface } from '../ui/floating-surface';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';

export type MobileMapViewMode = 'live' | 'trails' | 'places' | 'chat';

export interface BottomModeDockProps {
  tokens: MobileUiTokens;
  mode: MobileMapViewMode;
  unreadChatCount: number;
  showFitAll: boolean;
  onSelectMode: (mode: MobileMapViewMode) => void;
  onFitAll: () => void;
}

const MODE_ITEMS: ReadonlyArray<{
  mode: MobileMapViewMode;
  label: string;
  Icon: typeof MapPin;
}> = [
  { mode: 'live', label: 'Live', Icon: MapPin },
  { mode: 'trails', label: 'Trails', Icon: Route },
  { mode: 'places', label: 'Places', Icon: Layers },
  { mode: 'chat', label: 'Chat', Icon: MessageSquare },
];

/**
 * Direct mobile port of web's Bottom-Center Floating Map View Mode Switcher:
 * `Live | Trails | Places | Chat (badge) | Fit All`.
 */
export const BottomModeDock = React.memo(function BottomModeDock({
  tokens,
  mode,
  unreadChatCount,
  showFitAll,
  onSelectMode,
  onFitAll,
}: BottomModeDockProps) {
  return (
    <FloatingSurface
      tokens={tokens}
      testID="bottom-mode-dock"
      contentStyle={styles.dockRow}
    >
      {MODE_ITEMS.map(({ mode: itemMode, label, Icon }) => {
        const active = mode === itemMode;
        const fg = active ? tokens.activeFg : tokens.palette.inkSubtle;
        return (
          <Pressable
            key={itemMode}
            testID={`mode-dock-${itemMode}`}
            onPress={() => onSelectMode(itemMode)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.tabBtn,
              {
                borderRadius: tokens.radius.control,
                backgroundColor: active ? tokens.activeBg : 'transparent',
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Icon size={13} color={fg} strokeWidth={2.2} />
            <Text numberOfLines={1} style={[styles.tabLabel, { color: fg }]}>
              {label}
            </Text>
            {itemMode === 'chat' && mode !== 'chat' && unreadChatCount > 0 ? (
              <View style={styles.unreadBadge}>
                <Text style={styles.unreadBadgeText}>
                  {unreadChatCount > 9 ? '9+' : String(unreadChatCount)}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}

      {mode !== 'chat' && showFitAll && (
        <>
          <View
            style={[
              styles.divider,
              { backgroundColor: tokens.palette.border },
            ]}
          />
          <Pressable
            testID="mode-dock-fit-all"
            onPress={onFitAll}
            accessibilityRole="button"
            accessibilityLabel="Fit all group members"
            style={({ pressed }) => [
              styles.fitBtn,
              {
                borderRadius: tokens.radius.control,
                backgroundColor: pressed ? tokens.trackBg : 'transparent',
              },
            ]}
          >
            <Maximize2
              size={13}
              color={tokens.palette.inkSubtle}
              strokeWidth={2.2}
            />
          </Pressable>
        </>
      )}
    </FloatingSurface>
  );
});

const styles = StyleSheet.create({
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 4,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderCurve: 'continuous',
  },
  tabLabel: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  unreadBadge: {
    minWidth: 16,
    height: 16,
    borderRadius: 999,
    backgroundColor: '#059669',
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    fontSize: 9,
    fontFamily: APP_FONTS.monoSemiBold,
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  divider: {
    width: 1,
    height: 16,
    marginHorizontal: 2,
  },
  fitBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
});
