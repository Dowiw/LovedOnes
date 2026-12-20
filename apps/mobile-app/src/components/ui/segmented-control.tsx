import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { APP_FONTS } from './fonts';
import type { MobileUiTokens } from './m3-tokens';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: (color: string) => React.ReactNode;
  badgeCount?: number;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  tokens: MobileUiTokens;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  fullWidth?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact M3 tonal segmented track matching web's `rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800`.
 */
export function SegmentedControl<T extends string>({
  tokens,
  options,
  value,
  onChange,
  fullWidth = false,
  compact = false,
  style,
}: SegmentedControlProps<T>) {
  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: tokens.trackBg,
          borderRadius: tokens.radius.control,
        },
        fullWidth && styles.trackFull,
        style,
      ]}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const fg = active ? tokens.activeFg : tokens.palette.inkSubtle;
        return (
          <Pressable
            key={opt.value}
            disabled={opt.disabled}
            onPress={() => onChange(opt.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled: opt.disabled }}
            style={({ pressed }) => [
              styles.item,
              compact && styles.itemCompact,
              fullWidth && styles.itemFlex,
              {
                borderRadius: Math.max(4, tokens.radius.control - 2),
                backgroundColor: active ? tokens.activeBg : 'transparent',
                opacity: opt.disabled ? 0.45 : pressed ? 0.85 : 1,
              },
            ]}
          >
            {opt.icon ? opt.icon(fg) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                { color: fg },
              ]}
            >
              {opt.label}
            </Text>
            {opt.badgeCount && opt.badgeCount > 0 ? (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: active
                      ? tokens.isDark
                        ? '#18181b'
                        : '#ffffff'
                      : '#059669',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: active ? tokens.activeBg : '#ffffff' },
                  ]}
                >
                  {opt.badgeCount > 9 ? '9+' : String(opt.badgeCount)}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export interface SwitchPillProps {
  tokens: MobileUiTokens;
  checked: boolean;
  onToggle: () => void;
  onLabel?: string;
  offLabel?: string;
  accessibilityLabel?: string;
}

/**
 * Compact On/Off pill matching web's Day/Night switch pill.
 */
export function SwitchPill({
  tokens,
  checked,
  onToggle,
  onLabel = 'On',
  offLabel = 'Off',
  accessibilityLabel,
}: SwitchPillProps) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked }}
      style={({ pressed }) => [
        styles.switchPill,
        {
          borderRadius: tokens.radius.control,
          backgroundColor: checked ? tokens.activeBg : tokens.trackBg,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        },
      ]}
    >
      <Text
        style={[
          styles.switchText,
          { color: checked ? tokens.activeFg : tokens.palette.inkSubtle },
        ]}
      >
        {checked ? onLabel : offLabel}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    gap: 2,
    borderCurve: 'continuous',
  },
  trackFull: {
    width: '100%',
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderCurve: 'continuous',
  },
  itemCompact: {
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  itemFlex: {
    flex: 1,
  },
  label: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  badge: {
    minWidth: 16,
    height: 16,
    borderRadius: 999,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    fontFamily: APP_FONTS.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
  switchPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchText: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
});
