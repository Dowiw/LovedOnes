/**
 * Exact desktop web font families (matching `apps/web-dashboard/src/app/layout.tsx`):
 * - UI Sans: Plus Jakarta Sans (400–700)
 * - Mono / Tabular: JetBrains Mono (400–600)
 *
 * NOTE: On Android, omit `fontWeight` on any `<Text>` using these exact face names
 * so Android doesn't synthesize or fall back to Roboto.
 */
export const APP_FONTS = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  mono: 'JetBrainsMono_400Regular',
  monoMedium: 'JetBrainsMono_500Medium',
  monoSemiBold: 'JetBrainsMono_600SemiBold',
} as const;
