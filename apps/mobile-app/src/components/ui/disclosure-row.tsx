import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { APP_FONTS } from './fonts';
import type { MobileUiTokens } from './m3-tokens';

export interface DisclosureRowProps {
  tokens: MobileUiTokens;
  label: string;
  subtitle?: string;
  valueLabel?: string;
  swatchColor?: string;
  leading?: React.ReactNode;
  highlighted?: boolean;
  onPress: () => void;
  testID?: string;
}

/**
 * Progressive-disclosure row matching web's `Customizations >` and nested menu items.
 */
export function DisclosureRow({
  tokens,
  label,
  subtitle,
  valueLabel,
  swatchColor,
  leading,
  highlighted = false,
  onPress,
  testID,
}: DisclosureRowProps) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.row,
        {
          borderRadius: tokens.radius.control,
          backgroundColor: pressed
            ? tokens.trackBg
            : highlighted
              ? tokens.rowBg
              : 'transparent',
        },
      ]}
    >
      <View style={styles.left}>
        {leading}
        <View style={styles.textWrap}>
          <Text
            numberOfLines={1}
            style={[
              styles.label,
              {
                color: tokens.palette.ink,
                fontFamily: highlighted ? APP_FONTS.semibold : APP_FONTS.medium,
              },
            ]}
          >
            {label}
          </Text>
          {subtitle ? (
            <Text
              numberOfLines={1}
              style={[styles.subtitle, { color: tokens.palette.inkMuted }]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.right}>
        {swatchColor ? (
          <View
            style={[
              styles.swatch,
              {
                backgroundColor: swatchColor,
                borderColor: tokens.isDark ? '#3f3f46' : 'rgba(255,255,255,0.8)',
              },
            ]}
          />
        ) : null}
        {valueLabel ? (
          <Text style={[styles.valueLabel, { color: tokens.palette.inkMuted }]}>
            {valueLabel}
          </Text>
        ) : null}
        <ChevronRight size={14} color={tokens.palette.inkMuted} strokeWidth={2.2} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 8,
    borderCurve: 'continuous',
  },
  left: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  label: {
    fontSize: 12,
    flexShrink: 1,
  },
  subtitle: {
    fontSize: 10,
    fontFamily: APP_FONTS.regular,
    flexShrink: 1,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  swatch: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
  },
  valueLabel: {
    fontSize: 10,
    fontFamily: APP_FONTS.monoMedium,
    fontVariant: ['tabular-nums'],
  },
});
