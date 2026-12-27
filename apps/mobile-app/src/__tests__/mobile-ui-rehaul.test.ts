import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_CUSTOMIZATION,
  UserCustomizationSchema,
  findCountryAtCoordinates,
  pickZoomAwareClusterLabel,
} from '@loved-ones/shared';
import { buildMobileMapStyle } from '../services/pmtilesStyle';
import { buildMobileUiTokens } from '../components/ui/m3-tokens';
import {
  buildMobileScreenClusters,
  computeClusterSpreadBounds,
  projectCoordToScreen,
  reconcileAnimatedClusters,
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

  it('reconciles merging clusters with slot reuse, bumpNonce, and shrinking ghost slots', () => {
    const baseItem = (key: string, lat: number, lng: number) => ({
      key,
      kind: 'member' as const,
      id: key,
      latitude: lat,
      longitude: lng,
      screen: { x: 0, y: 0 },
      label: key,
    });

    const clusterA = {
      clusterId: 'c-a',
      isCluster: true,
      items: [baseItem('a', 52.52, 13.4), baseItem('b', 52.521, 13.401)],
      anchorLatitude: 52.5205,
      anchorLongitude: 13.4005,
      anchorScreen: { x: 100, y: 100 },
      offsets: [],
      summary: {
        primaryLabel: 'A',
        extraCount: 1,
        totalCount: 2,
        ariaLabel: 'A +1',
        counts: { place: 0, member: 2, video: 0 },
        previewItems: [],
      },
    };
    const clusterB = {
      clusterId: 'c-b',
      isCluster: true,
      items: [baseItem('c', 52.53, 13.41), baseItem('d', 52.531, 13.411)],
      anchorLatitude: 52.5305,
      anchorLongitude: 13.4105,
      anchorScreen: { x: 140, y: 140 },
      offsets: [],
      summary: {
        primaryLabel: 'C',
        extraCount: 1,
        totalCount: 2,
        ariaLabel: 'C +1',
        counts: { place: 0, member: 2, video: 0 },
        previewItems: [],
      },
    };

    const initial = reconcileAnimatedClusters([], [clusterA, clusterB], {
      nextTransitionId: 1,
    });
    expect(initial).toHaveLength(2);
    expect(initial.every((s) => !s.isGhost)).toBe(true);

    // Merge A + B into a single cluster containing all 4 members
    const merged = {
      clusterId: 'c-merged',
      isCluster: true,
      items: [...clusterA.items, ...clusterB.items],
      anchorLatitude: 52.525,
      anchorLongitude: 13.405,
      anchorScreen: { x: 120, y: 120 },
      offsets: [],
      summary: {
        primaryLabel: 'Merged',
        extraCount: 3,
        totalCount: 4,
        ariaLabel: 'Merged +3',
        counts: { place: 0, member: 4, video: 0 },
        previewItems: [],
      },
    };

    const afterMerge = reconcileAnimatedClusters(initial, [merged], {
      nextTransitionId: 2,
    });
    const live = afterMerge.filter((s) => !s.isGhost);
    const ghosts = afterMerge.filter((s) => s.isGhost);

    expect(live).toHaveLength(1);
    expect(live[0].bumpNonce).toBe(1);
    expect(live[0].toLat).toBeCloseTo(52.525, 5);
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].toLat).toBeCloseTo(52.525, 5);
    expect(ghosts[0].toLng).toBeCloseTo(13.405, 5);
  });

  it('keeps all split cluster pills visible with bumpNonce 0 on Pass C mount', () => {
    const mkItem = (key: string, label: string, lat: number, lon: number) => ({
      key,
      kind: 'member' as const,
      id: key,
      latitude: lat,
      longitude: lon,
      screen: { x: 100, y: 100 },
      label,
    });
    const mkCluster = (
      clusterId: string,
      anchorLatitude: number,
      anchorLongitude: number,
      items: ReturnType<typeof mkItem>[],
    ) => ({
      clusterId,
      isCluster: true,
      items,
      anchorLatitude,
      anchorLongitude,
      anchorScreen: { x: 100, y: 100 },
      offsets: [],
      summary: {
        primaryLabel: items[0].label,
        extraCount: items.length - 1,
        totalCount: items.length,
        ariaLabel: `${items[0].label} +${items.length - 1}`,
        counts: { place: 0, member: items.length, video: 0 },
        previewItems: [],
      },
    });

    const parent = mkCluster('a|b|c|d', 52.51, 13.44, [
      mkItem('a', 'alice', 52.5048, 13.4411),
      mkItem('b', 'ben', 52.5245, 13.4808),
      mkItem('c', 'walk', 52.5048, 13.4411),
      mkItem('d', 'bike', 52.5245, 13.4808),
    ]);
    const initial = reconcileAnimatedClusters([], [parent], { nextTransitionId: 1 });

    const splitA = mkCluster('a|c', 52.5048, 13.4411, [
      mkItem('a', 'alice', 52.5048, 13.4411),
      mkItem('c', 'walk', 52.5048, 13.4411),
    ]);
    const splitB = mkCluster('b|d', 52.5245, 13.4808, [
      mkItem('b', 'ben', 52.5245, 13.4808),
      mkItem('d', 'bike', 52.5245, 13.4808),
    ]);
    const next = reconcileAnimatedClusters(initial, [splitA, splitB], {
      nextTransitionId: 2,
    });
    const live = next.filter((s) => !s.isGhost);
    expect(live).toHaveLength(2);
    const freshPassC = live.find((s) => s.slotId.startsWith('slot-b|d-2-'));
    expect(freshPassC).toBeDefined();
    expect(freshPassC?.bumpNonce).toBe(0);
    expect(freshPassC?.fromLat).toBeCloseTo(52.51, 4);
    expect(freshPassC?.toLat).toBeCloseTo(52.5245, 4);
  });

  it('fades basemap layers inside buildMobileMapStyle without relying on Marker parent opacity', () => {
    const full = buildMobileMapStyle('http://localhost:8080', null, 'en', false, 'light', 1);
    const faded = buildMobileMapStyle('http://localhost:8080', null, 'en', false, 'light', 0.4);
    const bgFull = full.layers.find((l) => l.id === 'background') as {
      paint?: Record<string, unknown>;
    };
    const bgFaded = faded.layers.find((l) => l.id === 'background') as {
      paint?: Record<string, unknown>;
    };
    const landFull = full.layers.find((l) => l.id === 'landuse-green') as {
      paint?: Record<string, unknown>;
    };
    const landFaded = faded.layers.find((l) => l.id === 'landuse-green') as {
      paint?: Record<string, unknown>;
    };

    expect(bgFaded.paint?.['background-color']).not.toBe(bgFull.paint?.['background-color']);
    expect(Number(landFaded.paint?.['fill-opacity'])).toBeLessThan(
      Number(landFull.paint?.['fill-opacity']),
    );
  });

  it('resolves zoom-aware relative area labels (Germany when zoomed out, Berlin at city zoom)', () => {
    const country = findCountryAtCoordinates(52.52, 13.405);
    expect(country).toBe('Germany');

    const zoomedOut = pickZoomAwareClusterLabel({
      zoom: 4.5,
      fallbackLabel: 'Morning Café',
      hasPlaceInCluster: true,
      placeLabel: 'Morning Café',
      countryName: country,
      candidates: [{ kind: 'locality', label: 'Berlin', distanceMeters: 400 }],
    });
    expect(zoomedOut.label).toBe('Germany');

    const cityZoom = pickZoomAwareClusterLabel({
      zoom: 11,
      fallbackLabel: 'Morning Café',
      hasPlaceInCluster: true,
      placeLabel: 'Morning Café',
      countryName: country,
      candidates: [{ kind: 'locality', label: 'Berlin', distanceMeters: 400 }],
    });
    expect(cityZoom.label).toBe('Berlin');
  });
});
