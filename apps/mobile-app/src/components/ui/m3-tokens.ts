import {
  DEFAULT_USER_CUSTOMIZATION,
  resolveInterfaceThemeTokens,
  type M3ColorRoles,
  type ResolvedInterfaceTokens,
  type UserCustomization,
} from '@loved-ones/shared';
import { getOnboardingPalette, type OnboardingPalette } from '../../services/onboardingTheme';

export interface MobileUiTokens {
  scheme: 'light' | 'dark';
  isDark: boolean;
  isDefaultMonochrome: boolean;
  palette: OnboardingPalette;
  interfaceTokens: ResolvedInterfaceTokens;
  m3: M3ColorRoles;
  /** Floating capsule / popover background matching web `bg-white/95` / `dark:bg-zinc-900/95` with M3 tonal wash. */
  floatingBg: string;
  /** Floating capsule / popover border (accent-tinted when custom theme is selected, matching web). */
  floatingBorder: string;
  /** M3 tonal track background for segmented controls & subtle chips (`bg-zinc-100` / `dark:bg-zinc-800`). */
  trackBg: string;
  /** Elevated inner row background inside cards/popovers. */
  rowBg: string;
  /** Hairline divider matching `border-zinc-100` / `dark:border-zinc-800`. */
  divider: string;
  /** Primary active pill fill (`bg-zinc-950` / `dark:bg-zinc-100`, or user theme accent). */
  activeBg: string;
  /** High-contrast foreground on `activeBg`. */
  activeFg: '#ffffff' | '#09090b';
  /** Soft accent tint fill (e.g. selected filter/card highlight). */
  accentSoftBg: string;
  /** Readable accent label color on light/dark surfaces. */
  accentSoftText: string;
  /** Corner radii driven by user's `cornerStyle` preference (`crisp` | `balanced` | `soft`). */
  radius: {
    card: number;
    control: number;
    pill: number;
  };
  /** Visual preferences mirrored from web `UserCustomization.visualStyle`. */
  glassBlur: boolean;
  compact: boolean;
  reducedMotion: boolean;
  mapOpacity: number;
}

export function buildMobileUiTokens(
  scheme: 'light' | 'dark',
  customization: UserCustomization = DEFAULT_USER_CUSTOMIZATION,
): MobileUiTokens {
  const isDark = scheme === 'dark';
  const palette = getOnboardingPalette(scheme, customization);
  const interfaceTokens = resolveInterfaceThemeTokens(customization, scheme);
  const { m3, isDefaultMonochrome } = interfaceTokens;

  const floatingBg = m3.floatingSurface;
  const floatingBorder = isDefaultMonochrome
    ? isDark
      ? 'rgba(39, 39, 42, 0.95)'
      : 'rgba(228, 228, 231, 0.85)'
    : interfaceTokens.accentBorder;

  const trackBg = isDefaultMonochrome
    ? isDark
      ? '#27272a'
      : '#f4f4f5'
    : m3.surfaceContainerHigh;

  const rowBg = isDefaultMonochrome
    ? isDark
      ? 'rgba(39, 39, 42, 0.72)'
      : '#fafafa'
    : m3.surfaceContainer;

  const divider = isDefaultMonochrome
    ? isDark
      ? '#27272a'
      : '#f4f4f5'
    : m3.outlineVariant;

  return {
    scheme,
    isDark,
    isDefaultMonochrome,
    palette,
    interfaceTokens,
    m3,
    floatingBg,
    floatingBorder,
    trackBg,
    rowBg,
    divider,
    activeBg: interfaceTokens.accentBg,
    activeFg: interfaceTokens.accentFg,
    accentSoftBg: interfaceTokens.accentSoftBg,
    accentSoftText: interfaceTokens.accentSoftText,
    radius: interfaceTokens.cornerPx,
    glassBlur: customization.visualStyle.glassBlur,
    compact: customization.visualStyle.density === 'compact',
    reducedMotion: customization.visualStyle.reducedMotion,
    mapOpacity: Math.max(0.2, Math.min(1, customization.visualStyle.mapOpacity / 100)),
  };
}
