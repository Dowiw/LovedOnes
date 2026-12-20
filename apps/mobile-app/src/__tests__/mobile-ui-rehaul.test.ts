import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_CUSTOMIZATION, UserCustomizationSchema } from '@loved-ones/shared';
import { buildMobileUiTokens } from '../components/ui/m3-tokens';
import {
  buildMobileScreenClusters,
  computeClusterSpreadBounds,
  projectCoordToScreen,
} from '../components/map/mobile-map-clustering';

describe('Mobile UI Rehaul (#38): M3 tokens & screen-space clustering', () => {
  it('builds monochrome and chromatic M3 mobile UI tokens with 90% default mapOpacity', () => {
    const lightDefault = buildMobileUiTokens('light', DEFAULT_USER_CUSTOMIZATION);
    expect(lightDefault.isDefaultMonochrome).toBe(true);
    expect(lightDefault.mapOpacity).toBeCloseTo(0.9, 5);
    expect(lightDefault.floatingBg).toBe('rgba(255, 255, 255, 0.95)');
    expect(lightDefault.m3.surfaceContainer).toMatch(/^#[0-9a-f]{6}$/i);

    const pinkDark = buildMobileUiTokens(
      'dark',
      UserCustomizationSchema.parse({
        themeMode: 'preset',
        interfacePreset: 'pink',
        surfaceWash: 'subtle',
        visualStyle: { mapOpacity: 75, cornerStyle: 'soft' },
      }),
    );
    expect(pinkDark.isDefaultMonochrome).toBe(false);
    expect(pinkDark.mapOpacity).toBeCloseTo(0.75, 5);
    expect(pinkDark.radius.card).toBe(18);
    expect(pinkDark.floatingBorder).toBe(pinkDark.interfaceTokens.accentBorder);
  });

  it('projects coordinates symmetrically around viewport center', () => {
    const cam = { center: [13.405, 52.52] as [number, number], zoom: 12, bearing: 0 };
    const vp = { width: 390, height: 844 };

    const centerPt = projectCoordToScreen(13.405, 52.52, cam, vp);
    expect(centerPt.x).toBeCloseTo(195, 2);
    expect(centerPt.y).toBeCloseTo(422, 2);

    const eastPt = projectCoordToScreen(13.455, 52.52, cam, vp);
    const northPt = projectCoordToScreen(13.405, 52.55, cam, vp);
    expect(eastPt.x).toBeGreaterThan(centerPt.x);
    expect(northPt.y).toBeLessThan(centerPt.y);
  });

  it('clusters nearby mobile pins and detects spread vs co-located items', () => {
    const cam = { center: [13.405, 52.52] as [number, number], zoom: 10, bearing: 0 };
    const vp = { width: 390, height: 844 };

    const clusters = buildMobileScreenClusters(
      [
        {
          key: 'member:alice',
          kind: 'member',
          id: 'alice',
          latitude: 52.52,
          longitude: 13.405,
          label: 'alice',
        },
        {
          key: 'video:v1',
          kind: 'video',
          id: 'v1',
          latitude: 52.521,
          longitude: 13.406,
          label: 'Morning walk',
        },
        {
          key: 'member:far',
          kind: 'member',
          id: 'far',
          latitude: 48.1351,
          longitude: 11.582,
          label: 'munich',
        },
      ],
      cam,
      vp,
    );

    const grouped = clusters.find((c) => c.isCluster);
    expect(grouped).toBeDefined();
    expect(grouped!.items).toHaveLength(2);

    const spreadAtLowZoom = computeClusterSpreadBounds(grouped!, 10);
    expect(spreadAtLowZoom.hasSpread).toBe(true);

    const spreadAtHighZoom = computeClusterSpreadBounds(grouped!, 16.5);
    expect(spreadAtHighZoom.hasSpread).toBe(false);
  });
});
