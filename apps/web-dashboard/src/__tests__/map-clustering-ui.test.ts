import { describe, expect, it } from 'vitest';
import { computeScreenSpaceClusters, type ClusterableMapItem } from '@loved-ones/shared';
import {
  computeMarkerOffsetForSpiderfy,
  computePopupOffsetForSpiderfy,
  createCollapsedClusterElement,
  createExpandedSpiderfyHubElement,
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

  it('never places CSS `relative` or transform-animating classes on root MapLibre elements', () => {
    const clusters = computeScreenSpaceClusters([
      makeItem({ key: 'place:cafe', kind: 'place', label: 'Morning Café', screen: { x: 400, y: 300 } }),
      makeItem({ key: 'member:alice', kind: 'member', label: 'alice', screen: { x: 404, y: 306 } }),
    ]);
    const cluster = clusters[0];
    const created: Array<{
      tagName: string;
      className: string;
      style: Record<string, string>;
      attrs: Record<string, string>;
      children: unknown[];
      setAttribute(k: string, v: string): void;
      setAttributeNS(_ns: string | null, k: string, v: string): void;
      append(...nodes: unknown[]): void;
      appendChild(node: unknown): void;
      addEventListener(): void;
      classList: { add(...cls: string[]): void };
    }> = [];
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
        setAttributeNS(_ns: string | null, k: string, v: string) {
          this.attrs[k] = v;
        },
        append(...nodes: unknown[]) {
          this.children.push(...nodes);
        },
        appendChild(node: unknown) {
          this.children.push(node);
        },
        addEventListener() {},
        classList: {
          add(...cls: string[]) {
            el.className = [el.className, ...cls].filter(Boolean).join(' ');
          },
        },
      };
      created.push(el);
      return el;
    };

    const origDocument = globalThis.document;
    try {
      (globalThis as unknown as { document: unknown }).document = {
        createElement: makeEl,
        createElementNS: (_ns: string, tag: string) => makeEl(tag),
      };
      const pillRoot = createCollapsedClusterElement(cluster, {
        onHoverEnter: () => {},
        onHoverLeave: () => {},
        onClick: () => {},
      });
      const hubRoot = createExpandedSpiderfyHubElement(cluster, false, {
        onHubHoverEnter: () => {},
        onHubHoverLeave: () => {},
        onCollapse: () => {},
      });

      for (const root of [pillRoot, hubRoot]) {
        const classes = root.className.split(/\s+/);
        expect(classes).not.toContain('relative');
        expect(classes).not.toContain('lo-cluster-pill-in');
      }
    } finally {
      (globalThis as unknown as { document: unknown }).document = origDocument;
    }
  });
});
