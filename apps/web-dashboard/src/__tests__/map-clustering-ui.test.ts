import { describe, expect, it } from 'vitest';
import { computeScreenSpaceClusters, type ClusterableMapItem } from '@loved-ones/shared';
import {
  computeMarkerOffsetForSpiderfy,
  computePopupOffsetForSpiderfy,
  resolveSpiderfyPlan,
  VIDEO_BOTTOM_ANCHOR_CENTER_OFFSET_Y,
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

describe('mapClusterDom planning & offset alignment', () => {
  it('auto-reveals and pins the cluster containing a selected place, member, or active video', () => {
    const clusters = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 404, y: 306 } }),
      makeItem({ key: 'video:walk', kind: 'video', label: 'Morning Café', screen: { x: 406, y: 298 } }),
      makeItem({ key: 'member:bob', kind: 'member', label: 'bob', screen: { x: 700, y: 500 } }),
    ]);

    const plan = resolveSpiderfyPlan(clusters, null, 'video:walk');
    expect(plan.autoRevealHandled).toBe(true);
    expect(plan.expandedCluster?.summary.primaryLabel).toBe('Morning Café');
    expect(plan.nextExpandedState?.pinned).toBe(true);
    expect(plan.collapsedClusters).toHaveLength(0);
    expect(plan.singletons.map((s) => s.items[0]?.key)).toEqual(['member:bob']);
  });

  it('keeps hover-opened cluster expanded across minor GPS drift and closes when zooming splits items', () => {
    const initial = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 410, y: 304 } }),
    ]);

    const hoveredState = {
      clusterId: initial[0].clusterId,
      memberKeys: new Set(['place:cafe', 'member:alice']),
      pinned: false,
    };

    const stillOverlapping = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 416, y: 308 } }),
      makeItem({ key: 'video:new', kind: 'video', label: 'Morning Café', screen: { x: 402, y: 302 } }),
    ]);

    const kept = resolveSpiderfyPlan(stillOverlapping, hoveredState, null);
    expect(kept.expandedCluster?.items).toHaveLength(3);
    expect(kept.nextExpandedState?.pinned).toBe(false);

    const zoomedOutSeparated = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 300, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 480, y: 300 } }),
    ]);

    const collapsed = resolveSpiderfyPlan(zoomedOutSeparated, hoveredState, null);
    expect(collapsed.expandedCluster).toBeNull();
    expect(collapsed.nextExpandedState).toBeNull();
    expect(collapsed.singletons).toHaveLength(2);
  });

  it('compensates bottom-anchored video offsets and shifts popup offsets onto spiderfied markers', () => {
    expect(computeMarkerOffsetForSpiderfy('member', { x: 56, y: -8 })).toEqual([56, -8]);
    expect(computeMarkerOffsetForSpiderfy('video', { x: 56, y: -8 })).toEqual([
      56,
      -8 + VIDEO_BOTTOM_ANCHOR_CENTER_OFFSET_Y,
    ]);

    const popupOffset = computePopupOffsetForSpiderfy(18, 48, -24);
    expect(popupOffset).toMatchObject({
      bottom: [48, -42],
      center: [48, -24],
    });
  });
});
