import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_CUSTOMIZATION,
  resolveInterfaceThemeTokens,
  resolveM3ColorRoles,
  UserCustomizationSchema,
} from '../customization.js';

describe('M3 tonal color roles (resolveM3ColorRoles)', () => {
  it('generates neutral monochrome M3 roles for the default preset in light and dark schemes', () => {
    const light = resolveM3ColorRoles(DEFAULT_USER_CUSTOMIZATION, 'light');
    const dark = resolveM3ColorRoles(DEFAULT_USER_CUSTOMIZATION, 'dark');

    expect(light.primary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(dark.primary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(light.surfaceContainerLowest).toMatch(/^#[0-9a-f]{6}$/i);
    expect(dark.surfaceContainerHigh).toMatch(/^#[0-9a-f]{6}$/i);
    expect(light.floatingSurface).toBe('rgba(255, 255, 255, 0.95)');
    expect(dark.floatingSurface).toBe('rgba(24, 24, 27, 0.95)');
    expect(light.surface).not.toBe(dark.surface);
  });

  it('derives chromatic M3 tonal roles and accent-tinted floating borders for color presets', () => {
    const pinkPrefs = UserCustomizationSchema.parse({
      themeMode: 'preset',
      interfacePreset: 'pink',
      surfaceWash: 'subtle',
    });

    const tokens = resolveInterfaceThemeTokens(pinkPrefs, 'dark');
    expect(tokens.isDefaultMonochrome).toBe(false);
    expect(tokens.m3.primary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(tokens.m3.primaryContainer).toMatch(/^#[0-9a-f]{6}$/i);
    expect(tokens.m3.floatingBorder).toMatch(/^rgba\(/);
    expect(tokens.m3.floatingSurface).toMatch(/^rgba\(/);
  });

  it('keeps surfaces neutral when surfaceWash is off while preserving chromatic primary roles', () => {
    const neutralWashPrefs = UserCustomizationSchema.parse({
      themeMode: 'preset',
      interfacePreset: 'emerald',
      surfaceWash: 'off',
    });
    const monoDark = resolveM3ColorRoles(DEFAULT_USER_CUSTOMIZATION, 'dark');
    const emeraldNoWash = resolveM3ColorRoles(neutralWashPrefs, 'dark');

    expect(emeraldNoWash.surface).toBe(monoDark.surface);
    expect(emeraldNoWash.surfaceContainerHigh).toBe(monoDark.surfaceContainerHigh);
    expect(emeraldNoWash.primary).not.toBe(monoDark.primary);
    expect(emeraldNoWash.floatingSurface).toBe('rgba(24, 24, 27, 0.95)');
  });

  it('supports custom HSL theme seeds cleanly', () => {
    const customPrefs = UserCustomizationSchema.parse({
      themeMode: 'custom',
      customInterface: { hue: 215, saturation: 82, lightness: 52 },
      surfaceWash: 'bold',
    });
    const roles = resolveM3ColorRoles(customPrefs, 'light');
    expect(roles.primary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(roles.onPrimary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(roles.outlineVariant).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
