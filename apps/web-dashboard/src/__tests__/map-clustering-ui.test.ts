import { describe, expect, it } from 'vitest';
import { computeScreenSpaceClusters, type ClusterableMapItem } from '@loved-ones/shared';
import {
  CLUSTER_SPREAD_MAX_ZOOM,
  computeAnchoredPopoverPosition,
  computeClusterGeoBounds,
  createCollapsedClusterElement,
  findCountryAtCoordinates,
  formatClusterSectionSummary,
  formatZoomBreadcrumbLabel,
  getPreferredGeoKindsForZoom,
  groupClusterItemsBySection,
  isPointInViewport,
  matchReusableClusterEntry,
  normalizeProtomapsPlaceKind,
  pickZoomAwareClusterLabel,
  resolveOpenCluster,
  selectBalancedClusterPreview,
  shouldZoomToSpreadCluster,
  updateCollapsedClusterElement,
} from '../lib/mapClusterDom';

function makeItem(
  overrides: Partial<ClusterableMapItem> & Pick<ClusterableMapItem, 'key' | 'kind'>,
): ClusterableMapItem {
  return {
    id: overrides.key,
    latitude: 52.52,
    longitude: 13.405,
    screen: { x: 400, y: 300 },
    label: overrides.key,
    ...overrides,
  };
}

describe('mapClusterDom Zoom-to-Spread & grouped Popover/Card Strip helpers', () => {
  it('groups items under People, Moments, and Places and formats concise summaries', () => {
    const items: ClusterableMapItem[] = [
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café' }),
      makeItem({ key: 'video:v1', kind: 'video', label: 'Morning espresso' }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice' }),
      makeItem({ key: 'member:clara', kind: 'member', label: 'clara' }),
    ];

    const groups = groupClusterItemsBySection(items);
    expect(groups.map((g) => g.title)).toEqual(['People', 'Moments', 'Places']);
    expect(groups.map((g) => g.items.length)).toEqual([2, 1, 1]);
    expect(formatClusterSectionSummary(groups)).toBe('2 People · 1 Moment · 1 Place');

    const singularGroups = groupClusterItemsBySection([items[1], items[2]]);
    expect(formatClusterSectionSummary(singularGroups)).toBe('1 Person · 1 Moment');
  });

  it('balances preview rows across present sections when crowded and exposes hiddenCount', () => {
    const crowded: ClusterableMapItem[] = [
      makeItem({ key: 'member:a', kind: 'member', label: 'alice' }),
      makeItem({ key: 'member:b', kind: 'member', label: 'ben' }),
      makeItem({ key: 'member:c', kind: 'member', label: 'clara' }),
      makeItem({ key: 'member:d', kind: 'member', label: 'david' }),
      makeItem({ key: 'video:v1', kind: 'video', label: 'Espresso' }),
      makeItem({ key: 'video:v2', kind: 'video', label: 'Busker' }),
      makeItem({ key: 'place:p1', kind: 'place', label: 'Morning Café' }),
    ];

    const groups = groupClusterItemsBySection(crowded);
    const preview = selectBalancedClusterPreview(groups);
    expect(preview.totalCount).toBe(7);
    expect(preview.pickedCount).toBe(3);
    expect(preview.hiddenCount).toBe(4);
    expect(preview.pickedByKind.get('member')?.length).toBe(1);
    expect(preview.pickedByKind.get('video')?.length).toBe(1);
    expect(preview.pickedByKind.get('place')?.length).toBe(1);
  });

  it('decides whether a cluster click zooms to spread or opens the persistent UI directly', () => {
    const spreadCluster = {
      items: [
        makeItem({ key: 'member:a', kind: 'member', latitude: 52.52, longitude: 13.405 }),
        makeItem({ key: 'member:b', kind: 'member', latitude: 52.522, longitude: 13.408 }),
      ],
    };
    const bounds = computeClusterGeoBounds(spreadCluster.items);
    expect(bounds?.spanMeters).toBeGreaterThan(200);
    expect(shouldZoomToSpreadCluster(spreadCluster, 12)).toBe(true);
    expect(shouldZoomToSpreadCluster(spreadCluster, CLUSTER_SPREAD_MAX_ZOOM)).toBe(false);

    const colocatedCluster = {
      items: [
        makeItem({ key: 'member:a', kind: 'member', latitude: 52.52, longitude: 13.405 }),
        makeItem({ key: 'video:v1', kind: 'video', latitude: 52.52002, longitude: 13.40502 }),
      ],
    };
    expect(shouldZoomToSpreadCluster(colocatedCluster, 12)).toBe(false);

    expect(formatZoomBreadcrumbLabel(3.2)).toBe('World');
    expect(formatZoomBreadcrumbLabel(8)).toBe('Region');
    expect(formatZoomBreadcrumbLabel(12)).toBe('City');
    expect(formatZoomBreadcrumbLabel(15.5)).toBe('Area');
  });

  it('auto-reveals selected items, keeps open clusters across minor GPS drift, and closes when split', () => {
    const clusters = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 404, y: 306 } }),
      makeItem({ key: 'video:walk', kind: 'video', label: 'Morning Café', screen: { x: 406, y: 298 } }),
      makeItem({ key: 'member:bob', kind: 'member', label: 'bob', screen: { x: 700, y: 500 } }),
    ]);

    const revealed = resolveOpenCluster(clusters, null, 'video:walk');
    expect(revealed.autoRevealHandled).toBe(true);
    expect(revealed.openCluster?.summary.primaryLabel).toBe('Morning Café');
    expect(revealed.collapsedClusters).toHaveLength(1);
    expect(revealed.singletons.map((s) => s.items[0]?.key)).toEqual(['member:bob']);

    const openState = revealed.nextOpenState!;
    const drifted = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 416, y: 308 } }),
    ]);
    expect(resolveOpenCluster(drifted, openState, null).openCluster?.items).toHaveLength(2);

    const separated = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 250, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 480, y: 300 } }),
    ]);
    const closed = resolveOpenCluster(separated, openState, null);
    expect(closed.openCluster).toBeNull();
    expect(closed.nextOpenState).toBeNull();
    expect(closed.singletons).toHaveLength(2);
  });

  it('computes unclamped 4-way popover placement avoiding obstacles and allowing least overlap when boxed in', () => {
    const rightSide = computeAnchoredPopoverPosition(
      { x: 240, y: 300 },
      { width: 1200, height: 800 },
      { width: 272, height: 220 },
    );
    expect(rightSide.side).toBe('right');
    expect(rightSide.left).toBe(266);

    // Near right edge with vertical room: flips left cleanly
    const flippedLeft = computeAnchoredPopoverPosition(
      { x: 1080, y: 400 },
      { width: 1200, height: 800 },
      { width: 272, height: 220 },
      { pillGapX: 30, edgeMargin: 16, topSafeMargin: 16, bottomSafeMargin: 82 },
    );
    expect(flippedLeft.side).toBe('left');
    expect(flippedLeft.left).toBe(1080 - 30 - 272);
    expect(flippedLeft.top).toBe(400 - 220 * 0.4);

    // Near bottom edge too: picks least-overflow placement (above) without clamping
    const nearBottom = computeAnchoredPopoverPosition(
      { x: 1080, y: 740 },
      { width: 1200, height: 800 },
      { width: 272, height: 220 },
      { pillGapX: 30, pillGapY: 30, edgeMargin: 16, topSafeMargin: 16, bottomSafeMargin: 82 },
    );
    expect(nearBottom.side).toBe('above');
    expect(nearBottom.top).toBe(740 - 30 - 220);

    // Obstacle blocking right, left, and below picks clear above
    const pickedAbove = computeAnchoredPopoverPosition(
      { x: 500, y: 400 },
      { width: 1200, height: 800 },
      { width: 272, height: 220 },
      {
        pillGapX: 30,
        pillGapY: 28,
        obstacles: [
          { left: 530, top: 380, right: 860, bottom: 680 },
          { left: 140, top: 380, right: 470, bottom: 680 },
          { left: 300, top: 430, right: 700, bottom: 700 },
        ],
      },
    );
    expect(pickedAbove.side).toBe('above');

    // All 4 blocked: still returns a valid placement (lowest overlap penalty)
    const boxedIn = computeAnchoredPopoverPosition(
      { x: 500, y: 400 },
      { width: 1000, height: 800 },
      { width: 272, height: 220 },
      {
        pillGapX: 30,
        pillGapY: 28,
        obstacles: [{ left: 0, top: 0, right: 1000, bottom: 800 }],
      },
    );
    expect(['right', 'left', 'above', 'below']).toContain(boxedIn.side);

    // Locked preferredSide stays unclamped on exact subpixel coordinates while panning
    const lockedLeft = computeAnchoredPopoverPosition(
      { x: 100.4, y: 300.25 },
      { width: 1200, height: 800 },
      { width: 272, height: 220 },
      { pillGapX: 30, edgeMargin: 16, preferredSide: 'left', round: false },
    );
    expect(lockedLeft.side).toBe('left');
    expect(lockedLeft.left).toBeCloseTo(100.4 - 30 - 272, 4);
    expect(lockedLeft.top).toBeCloseTo(300.25 - 220 * 0.4, 4);

    // Viewport exit detection for auto-close
    expect(isPointInViewport({ x: 50, y: 50 }, { width: 1000, height: 800 })).toBe(true);
    expect(isPointInViewport({ x: -1, y: 50 }, { width: 1000, height: 800 })).toBe(false);
    expect(isPointInViewport({ x: 1001, y: 50 }, { width: 1000, height: 800 })).toBe(false);
  });

  it('never places CSS `relative` or transform-animating classes on root MapLibre pill elements', () => {
    const clusters = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 404, y: 306 } }),
    ]);
    const cluster = clusters[0];
    const makeEl = (tag: string) => {
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        style: {} as Record<string, string>,
        attrs: {} as Record<string, string>,
        children: [] as unknown[],
        type: '',
        title: '',
        textContent: '',
        innerHTML: '',
        src: '',
        alt: '',
        onerror: null as (() => void) | null,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        append(...nodes: unknown[]) {
          this.children.push(...nodes);
        },
        appendChild(node: unknown) {
          this.children.push(node);
        },
        addEventListener() {},
      };
      return el;
    };

    const origDocument = globalThis.document;
    try {
      (globalThis as unknown as { document: unknown }).document = {
        createElement: makeEl,
      };
      const pillRoot = createCollapsedClusterElement(cluster, {
        isOpen: true,
        onClick: () => {},
      });
      const classes = pillRoot.className.split(/\s+/);
      expect(classes).not.toContain('relative');
      expect(classes).not.toContain('lo-cluster-pill-in');
      expect(pillRoot.style.zIndex).toBe('36');
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
    }
  });

  it('reuses the best overlapping cluster pill in place and updates its label, badge, and click payload', () => {
    const baseCluster = computeScreenSpaceClusters([
      makeItem({ key: 'member:ben', kind: 'member', label: 'ben', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'video:v1', kind: 'video', label: 'Park walk', screen: { x: 406, y: 302 } }),
    ])[0];
    const mergedCluster = computeScreenSpaceClusters([
      makeItem({ key: 'member:ben', kind: 'member', label: 'ben', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'video:v1', kind: 'video', label: 'Park walk', screen: { x: 406, y: 302 } }),
      makeItem({ key: 'place:office', kind: 'place', label: 'Downtown Office', screen: { x: 412, y: 308 } }),
    ])[0];

    const matched = matchReusableClusterEntry(mergedCluster, [
      {
        clusterId: 'other',
        memberKeys: new Set(['place:office']),
        totalCount: 1,
      },
      {
        clusterId: baseCluster.clusterId,
        memberKeys: new Set(['member:ben', 'video:v1']),
        totalCount: 2,
      },
    ]);
    expect(matched?.clusterId).toBe(baseCluster.clusterId);
    expect(
      matchReusableClusterEntry(mergedCluster, [
        { clusterId: 'disjoint', memberKeys: new Set(['member:zoe']), totalCount: 1 },
      ]),
    ).toBeNull();

    const makeEl = (tag: string) => {
      const classSet = new Set<string>();
      const el = {
        tagName: tag.toUpperCase(),
        _className: '',
        get className() {
          return this._className;
        },
        set className(val: string) {
          this._className = val;
          classSet.clear();
          for (const token of val.split(/\s+/)) {
            if (token) classSet.add(token);
          }
        },
        classList: {
          add(...tokens: string[]) {
            for (const t of tokens) classSet.add(t);
            el._className = Array.from(classSet).join(' ');
          },
          remove(...tokens: string[]) {
            for (const t of tokens) classSet.delete(t);
            el._className = Array.from(classSet).join(' ');
          },
          contains(token: string) {
            return classSet.has(token);
          },
        },
        offsetWidth: 120,
        style: {} as Record<string, string>,
        attrs: {} as Record<string, string>,
        children: [] as unknown[],
        listeners: {} as Record<string, Array<(ev: { stopPropagation: () => void }) => void>>,
        type: '',
        title: '',
        textContent: '',
        innerHTML: '',
        src: '',
        alt: '',
        onerror: null as (() => void) | null,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        append(...nodes: unknown[]) {
          this.children.push(...nodes);
        },
        appendChild(node: unknown) {
          this.children.push(node);
        },
        replaceChildren(...nodes: unknown[]) {
          this.children = [...nodes];
        },
        addEventListener(type: string, fn: (ev: { stopPropagation: () => void }) => void) {
          this.listeners[type] = [...(this.listeners[type] ?? []), fn];
        },
      };
      return el;
    };

    const origDocument = globalThis.document;
    try {
      (globalThis as unknown as { document: unknown }).document = { createElement: makeEl };
      const clickedIds: string[] = [];
      const pillRoot = createCollapsedClusterElement(baseCluster, {
        isOpen: false,
        displayLabel: 'Berlin',
        onClick: (c) => clickedIds.push(c.clusterId),
      });

      const updated = updateCollapsedClusterElement(
        pillRoot,
        mergedCluster,
        {
          isOpen: true,
          displayLabel: 'Berlin',
          onClick: (c) => clickedIds.push(c.clusterId),
        },
        { bump: true },
      );

      expect(updated).toBe(true);
      const rootClasses = pillRoot.className.split(/\s+/);
      expect(rootClasses).not.toContain('relative');
      expect(rootClasses).not.toContain('lo-cluster-pill-bump');
      expect(pillRoot.style.zIndex).toBe('36');

      const btn = (pillRoot as unknown as { children: Array<ReturnType<typeof makeEl>> }).children[0];
      expect(btn.attrs['aria-expanded']).toBe('true');
      expect(btn.attrs['aria-label']).toBe('Berlin and 2 nearby items');
      expect(btn.classList.contains('lo-cluster-pill-in')).toBe(false);
      expect(btn.classList.contains('lo-cluster-pill-bump')).toBe(true);
      expect(btn.children[1]).toMatchObject({ textContent: 'Berlin' });
      expect(btn.children[2]).toMatchObject({ textContent: '+2' });

      btn.listeners.click?.[0]?.({ stopPropagation: () => {} });
      expect(clickedIds).toEqual([mergedCluster.clusterId]);
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
    }
  });

  it('picks zoom-aware Protomaps labels (Germany / Berlin / Mitte / Place) while protecting fuzzy-only clusters', () => {
    expect(normalizeProtomapsPlaceKind('country')).toBe('country');
    expect(normalizeProtomapsPlaceKind('region')).toBe('region');
    expect(normalizeProtomapsPlaceKind('locality')).toBe('locality');
    expect(normalizeProtomapsPlaceKind('neighbourhood')).toBe('neighborhood');
    expect(normalizeProtomapsPlaceKind('suburb')).toBe('neighborhood');
    expect(normalizeProtomapsPlaceKind(undefined)).toBeNull();

    expect(getPreferredGeoKindsForZoom(4)[0]).toBe('country');
    expect(getPreferredGeoKindsForZoom(8)[0]).toBe('region');
    expect(getPreferredGeoKindsForZoom(12)[0]).toBe('locality');
    expect(getPreferredGeoKindsForZoom(14.5)[0]).toBe('neighborhood');

    const candidates = [
      { kind: 'country' as const, label: 'France', distanceMeters: 180_000 },
      { kind: 'region' as const, label: 'Brandenburg', distanceMeters: 25_000 },
      { kind: 'locality' as const, label: 'Berlin', distanceMeters: 8_000 },
      { kind: 'locality' as const, label: 'Potsdam', distanceMeters: 29_000 },
      { kind: 'neighborhood' as const, label: 'Mitte', distanceMeters: 1_500 },
    ];

    // Exact country polygon (Germany) always beats a neighboring country centroid (France)
    expect(
      pickZoomAwareClusterLabel({
        zoom: 4,
        fallbackLabel: 'Home Base',
        hasPlaceInCluster: true,
        placeLabel: 'Home Base',
        countryName: 'Germany',
        candidates,
      }),
    ).toEqual({ label: 'Germany', heading: 'At Germany', isGeographic: true, kind: 'country' });

    // Offline country fallback still resolves cleanly when vector tiles are absent
    expect(
      pickZoomAwareClusterLabel({
        zoom: 2.5,
        fallbackLabel: 'Home Base',
        hasPlaceInCluster: true,
        placeLabel: 'Home Base',
        countryName: 'Germany',
        candidates: [],
      }),
    ).toEqual({ label: 'Germany', heading: 'At Germany', isGeographic: true, kind: 'country' });

    // Closest geographic locality wins in meters
    expect(
      pickZoomAwareClusterLabel({
        zoom: 12,
        fallbackLabel: 'Home Base',
        hasPlaceInCluster: true,
        placeLabel: 'Home Base',
        countryName: 'Germany',
        candidates,
      }),
    ).toEqual({ label: 'Berlin', heading: 'At Berlin', isGeographic: true, kind: 'locality' });

    expect(
      pickZoomAwareClusterLabel({
        zoom: 14.5,
        fallbackLabel: 'Morning Café',
        hasPlaceInCluster: true,
        placeLabel: 'Morning Café',
        countryName: 'Germany',
        candidates,
      }),
    ).toEqual({ label: 'Mitte', heading: 'At Mitte', isGeographic: true, kind: 'neighborhood' });

    expect(
      pickZoomAwareClusterLabel({
        zoom: 17,
        fallbackLabel: 'Morning Café',
        hasPlaceInCluster: true,
        placeLabel: 'Morning Café',
        countryName: 'Germany',
        candidates,
      }),
    ).toEqual({ label: 'Morning Café', heading: 'At Morning Café', isGeographic: false, kind: 'place' });

    // Fuzzy-only clusters never leak a saved Place name even at street zoom
    expect(
      pickZoomAwareClusterLabel({
        zoom: 17,
        fallbackLabel: 'ben',
        hasPlaceInCluster: true,
        placeLabel: 'Home Base',
        countryName: 'Germany',
        candidates,
        onlyFuzzed: true,
      }),
    ).toEqual({ label: 'Mitte', heading: 'At Mitte', isGeographic: true, kind: 'neighborhood' });

    // Without polygon match or cached tiles, member fallback avoids "At alice"
    expect(
      pickZoomAwareClusterLabel({
        zoom: 12,
        fallbackLabel: 'alice',
        hasPlaceInCluster: false,
        candidates: [],
      }),
    ).toEqual({ label: 'alice', heading: 'alice', isGeographic: false, kind: 'fallback' });
  });

  it('resolves exact countries offline from bundled WORLD_LAND_GEOJSON polygons', () => {
    expect(findCountryAtCoordinates(52.52, 13.405)).toBe('Germany');
    expect(findCountryAtCoordinates(48.1351, 11.582)).toBe('Germany');
    expect(findCountryAtCoordinates(48.8566, 2.3522)).toBe('France');
    expect(findCountryAtCoordinates(51.5072, -0.1276)).toBe('United Kingdom');
    expect(findCountryAtCoordinates(35.6762, 139.6503)).toBe('Japan');
    // Longitude wrap-around
    expect(findCountryAtCoordinates(52.52, 13.405 + 360)).toBe('Germany');
    // Open Atlantic ocean & invalid coordinates
    expect(findCountryAtCoordinates(45, -35)).toBeNull();
    expect(findCountryAtCoordinates(95, 0)).toBeNull();
    expect(findCountryAtCoordinates(Number.NaN, 13.4)).toBeNull();
  });
});
