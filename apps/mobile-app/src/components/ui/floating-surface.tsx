import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { APP_FONTS } from './fonts';
import type { MobileUiTokens } from './m3-tokens';

export interface FloatingSurfaceProps {
  tokens: MobileUiTokens;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  elevated?: boolean;
  borderRadius?: number;
  testID?: string;
}

/**
 * Unified frosted-glass M3 floating surface matching web's `rounded-xl border bg-white/95 backdrop-blur-xl`
 * across both Android and iOS.
 */
export const FloatingSurface = React.memo(function FloatingSurface({
  tokens,
  children,
  style,
  contentStyle,
  elevated = false,
  borderRadius,
  testID,
}: FloatingSurfaceProps) {
  const radius = borderRadius ?? tokens.radius.card;
  const shadow = elevated
    ? tokens.isDark
      ? '0 14px 36px rgba(0, 0, 0, 0.48)'
      : '0 14px 36px rgba(9, 9, 11, 0.16)'
    : tokens.isDark
      ? '0 8px 24px rgba(0, 0, 0, 0.36)'
      : '0 8px 24px rgba(9, 9, 11, 0.10)';
  // Android software/offscreen BlurView over a live MapLibre surface adds heavy per-frame
  // latency while `tokens.floatingBg` is already ~95% opaque; keep native blur on iOS only.
  const useNativeBlur = tokens.glassBlur && Platform.OS === 'ios';

  return (
    <View
      testID={testID}
      style={[
        styles.surfaceShell,
        {
          borderRadius: radius,
          borderColor: tokens.floatingBorder,
          backgroundColor: tokens.floatingBg,
          boxShadow: shadow,
        },
        style,
      ]}
    >
      {useNativeBlur && (
        <BlurView
          intensity={tokens.isDark ? 36 : 42}
          tint={tokens.isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}
      <View
        style={[
          styles.surfaceTint,
          useNativeBlur && { backgroundColor: tokens.floatingBg },
          contentStyle,
        ]}
      >
        {children}
      </View>
    </View>
  );
});

export interface FloatingIconButtonProps {
  tokens: MobileUiTokens;
  active?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  icon: React.ReactNode;
  badgeCount?: number;
  liveDot?: boolean;
  size?: number;
  testID?: string;
}

/**
 * 40×40 floating square corner trigger matching web's bottom-left Controls and bottom-right Inspector buttons.
 */
export const FloatingIconButton = React.memo(function FloatingIconButton({
  tokens,
  active = false,
  onPress,
  accessibilityLabel,
  icon,
  badgeCount = 0,
  liveDot = false,
  size = 40,
  testID,
}: FloatingIconButtonProps) {
  const radius = tokens.radius.card;
  const shadow = tokens.isDark
    ? '0 8px 24px rgba(0, 0, 0, 0.38)'
    : '0 8px 24px rgba(9, 9, 11, 0.12)';

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      style={({ pressed }) => [
        styles.iconBtn,
        {
          width: size,
          height: size,
          borderRadius: radius,
          borderColor: active ? tokens.activeBg : tokens.floatingBorder,
          backgroundColor: active ? tokens.activeBg : tokens.floatingBg,
          boxShadow: shadow,
          transform: [{ scale: pressed ? 0.94 : 1 }],
        },
      ]}
    >
      {icon}
      {liveDot && !active && (
        <View
          style={[
            styles.liveDot,
            { borderColor: tokens.isDark ? '#18181b' : '#ffffff' },
          ]}
        />
      )}
      {!active && badgeCount > 0 && (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: tokens.activeBg,
              borderColor: tokens.isDark ? '#18181b' : '#ffffff',
            },
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              { color: tokens.activeFg },
            ]}
          >
            {badgeCount > 9 ? '9+' : String(badgeCount)}
          </Text>
        </View>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  surfaceShell: {
    borderWidth: 1,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  surfaceTint: {
    width: '100%',
  },
  iconBtn: {
    borderWidth: 1,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveDot: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10b981',
    borderWidth: 1.5,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 999,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    fontFamily: APP_FONTS.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
});
