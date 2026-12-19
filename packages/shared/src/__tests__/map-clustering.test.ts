import { describe, expect, it } from 'vitest';
import {
  computeScreenSpaceClusters,
  computeSpiderfyOffsets,
  findClusterByMemberKeys,
  type ClusterableMapItem,
} from '../map-clustering.js';

function makeItem(
  overrides: Partial<ClusterableMapItem> & Pick<ClusterableMapItem, 'key' | 'kind'>,
): ClusterableMapItem {
  return {
    id: overrides.key,
    latitude: 52.52,
    longitude: 13.405,
    screen: { x: 200, y: 200 },
    label: overrides.key,
    ...overrides,
  };
}

describe('computeSpiderfyOffsets', () => {
  it('returns an empty list for non-positive counts and zero offset for singletons', () => {
    expect(computeSpiderfyOffsets(0)).toEqual([]);
    expect(computeSpiderfyOffsets(-2)).toEqual([]);
    expect(computeSpiderfyOffsets(1)).toEqual([{ x: 0, y: 0, angleRad: 0, spokeLengthPx: 0 }]);
  });

  it('places 2 items symmetrically left and right without vertical collision', () => {
    const offsets = computeSpiderfyOffsets(2);
    expect(offsets).toHaveLength(2);
    expect(offsets[0].x).toBeLessThan(0);
    expect(offsets[1].x).toBeGreaterThan(0);
    expect(offsets[1].x - offsets[0].x).toBeGreaterThanOrEqual(100);
  });

  it('keeps spiral items separated for crowded spots (>= 7 items)', () => {
    const offsets = computeSpiderfyOffsets(10);
    expect(offsets).toHaveLength(10);
    for (let i = 0; i < offsets.length; i += 1) {
      for (let j = i + 1; j < offsets.length; j += 1) {
        const dist = Math.hypot(offsets[i].x - offsets[j].x, offsets[i].y - offsets[j].y);
        expect(dist).toBeGreaterThanOrEqual(42);
      }
    }
  });
});

describe('computeScreenSpaceClusters', () => {
  it('merges overlapping place, member, and video items and anchors on the place', () => {
    const clusters = computeScreenSpaceClusters([
      makeItem({
        key: 'video:clip-1',
        kind: 'video',
        label: 'alice',
        latitude: 52.5202,
        longitude: 13.4053,
        screen: { x: 405, y: 312 },
      }),
      makeItem({
        key: 'member:clara',
        kind: 'member',
        label: 'clara',
        latitude: 52.5201,
        longitude: 13.4051,
        screen: { x: 398, y: 304 },
      }),
      makeItem({
        key: 'place:cafe',
        kind: 'place',
        label: 'Morning Café',
        latitude: 52.52,
        longitude: 13.405,
        screen: { x: 400, y: 300 },
        previewColor: '#0d9488',
      }),
      makeItem({
        key: 'member:far',
        kind: 'member',
        label: 'bob',
        latitude: 52.53,
        longitude: 13.43,
        screen: { x: 750, y: 600 },
      }),
    ]);

    expect(clusters).toHaveLength(2);
    const stacked = clusters.find((c) => c.isCluster);
    const solo = clusters.find((c) => !c.isCluster);

    expect(stacked).toBeDefined();
    expect(stacked?.items).toHaveLength(3);
    expect(stacked?.anchorLatitude).toBe(52.52);
    expect(stacked?.anchorLongitude).toBe(13.405);
    expect(stacked?.summary.primaryLabel).toBe('Morning Café');
    expect(stacked?.summary.extraCount).toBe(2);
    expect(stacked?.summary.totalCount).toBe(3);
    expect(stacked?.summary.previewItems.map((p) => p.kind)).toEqual(['member', 'place', 'video']);
    expect(stacked?.offsets).toHaveLength(3);

    expect(solo?.items.map((i) => i.key)).toEqual(['member:far']);
  });

  it('keeps distinct clusters separated beyond thresholdPx and matches open clusters by member overlap', () => {
    const clusters = computeScreenSpaceClusters(
      [
        makeItem({ key: 'member:a', kind: 'member', label: 'alice', screen: { x: 100, y: 100 } }),
        makeItem({ key: 'video:b', kind: 'video', label: 'alice', screen: { x: 118, y: 112 } }),
        makeItem({ key: 'member:c', kind: 'member', label: 'bob', screen: { x: 260, y: 100 } }),
      ],
      { thresholdPx: 48 },
    );

    const openMatch = findClusterByMemberKeys(clusters, new Set(['member:a']));
    expect(openMatch).not.toBeNull();
    expect(openMatch?.items.map((i) => i.key)).toEqual(['member:a', 'video:b']);

    const noMatch = findClusterByMemberKeys(clusters, new Set(['member:c']));
    expect(noMatch).toBeNull();
  });
});
