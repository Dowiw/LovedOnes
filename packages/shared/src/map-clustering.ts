export type MapClusterItemKind = 'place' | 'member' | 'video';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ClusterableMapItem<TMeta = unknown> {
  /** Globally unique stable key across item kinds, e.g. `place:<id>`, `member:<userId>`, `video:<id>`. */
  key: string;
  kind: MapClusterItemKind;
  id: string;
  latitude: number;
  longitude: number;
  screen: ScreenPoint;
  label: string;
  previewColor?: string | null;
  previewAvatarUrl?: string | null;
  priority?: number;
  meta?: TMeta;
}

export interface SpiderfyOffset {
  x: number;
  y: number;
  angleRad: number;
  spokeLengthPx: number;
}

export interface MapClusterPreviewItem {
  key: string;
  kind: MapClusterItemKind;
  label: string;
  previewColor?: string | null;
  previewAvatarUrl?: string | null;
}

export interface MapClusterSummary {
  primaryLabel: string;
  extraCount: number;
  totalCount: number;
  ariaLabel: string;
  counts: Record<MapClusterItemKind, number>;
  previewItems: MapClusterPreviewItem[];
}

export interface MapClusterGroup<TMeta = unknown> {
  clusterId: string;
  isCluster: boolean;
  items: ClusterableMapItem<TMeta>[];
  anchorLatitude: number;
  anchorLongitude: number;
  anchorScreen: ScreenPoint;
  offsets: SpiderfyOffset[];
  summary: MapClusterSummary;
}

export interface SpiderfyLayoutOptions {
  circleThreshold?: number;
  circleMinRadiusPx?: number;
  arcSpacingPx?: number;
  spiralStartRadiusPx?: number;
  spiralStepFactor?: number;
  spiralArcSpacingPx?: number;
}

export interface ScreenSpaceClusterOptions extends SpiderfyLayoutOptions {
  thresholdPx?: number;
}

export const DEFAULT_CLUSTER_THRESHOLD_PX = 48;

const KIND_SEED_PRIORITY: Record<MapClusterItemKind, number> = {
  place: 3,
  member: 2,
  video: 1,
};

function isFiniteCoord(lat: number, lon: number, screen: ScreenPoint): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    Number.isFinite(screen.x) &&
    Number.isFinite(screen.y)
  );
}

/**
 * Computes screen-space pixel offsets around a cluster hub `(0, 0)` so
 * co-located items never touch: horizontal pair for 2 items, an evenly
 * spaced ring up to `circleThreshold`, and an Archimedean spiral beyond that.
 */
export function computeSpiderfyOffsets(
  count: number,
  options: SpiderfyLayoutOptions = {},
): SpiderfyOffset[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const total = Math.floor(count);
  if (total === 1) {
    return [{ x: 0, y: 0, angleRad: 0, spokeLengthPx: 0 }];
  }

  const circleThreshold = options.circleThreshold ?? 6;
  const circleMinRadiusPx = options.circleMinRadiusPx ?? 54;
  const arcSpacingPx = options.arcSpacingPx ?? 64;
  const spiralStartRadiusPx = options.spiralStartRadiusPx ?? 48;
  const spiralStepFactor = options.spiralStepFactor ?? 7.5;
  const spiralArcSpacingPx = options.spiralArcSpacingPx ?? 62;

  if (total === 2) {
    const spreadX = Math.max(circleMinRadiusPx, 56);
    const y = -8;
    const spoke = Math.hypot(spreadX, y);
    return [
      {
        x: -spreadX,
        y,
        angleRad: Math.atan2(y, -spreadX),
        spokeLengthPx: Math.round(spoke * 10) / 10,
      },
      {
        x: spreadX,
        y,
        angleRad: Math.atan2(y, spreadX),
        spokeLengthPx: Math.round(spoke * 10) / 10,
      },
    ];
  }

  if (total <= circleThreshold) {
    const radius = Math.max(circleMinRadiusPx, (total * arcSpacingPx) / (2 * Math.PI));
    const offsets: SpiderfyOffset[] = [];
    for (let i = 0; i < total; i += 1) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / total;
      const x = Math.round(radius * Math.cos(angle));
      const y = Math.round(radius * Math.sin(angle));
      offsets.push({
        x,
        y,
        angleRad: angle,
        spokeLengthPx: Math.round(Math.hypot(x, y) * 10) / 10,
      });
    }
    return offsets;
  }

  const offsets: SpiderfyOffset[] = [];
  let thetaOffset = 0;
  for (let i = 0; i < total; i += 1) {
    const radius = spiralStartRadiusPx + spiralStepFactor * thetaOffset;
    const angle = -Math.PI / 2 + thetaOffset;
    const x = Math.round(radius * Math.cos(angle));
    const y = Math.round(radius * Math.sin(angle));
    offsets.push({
      x,
      y,
      angleRad: angle,
      spokeLengthPx: Math.round(Math.hypot(x, y) * 10) / 10,
    });
    thetaOffset += spiralArcSpacingPx / Math.max(radius, 32);
  }
  return offsets;
}

/**
 * Builds human-readable summary metadata and up to 3 diverse preview chips
 * for a collapsed cluster stack pill.
 */
export function summarizeClusterItems<TMeta>(
  items: readonly ClusterableMapItem<TMeta>[],
): MapClusterSummary {
  const counts: Record<MapClusterItemKind, number> = {
    place: 0,
    member: 0,
    video: 0,
  };
  for (const item of items) {
    counts[item.kind] += 1;
  }

  const sorted = [...items].sort((a, b) => {
    const kindDiff = KIND_SEED_PRIORITY[b.kind] - KIND_SEED_PRIORITY[a.kind];
    if (kindDiff !== 0) return kindDiff;
    const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (priorityDiff !== 0) return priorityDiff;
    return a.key.localeCompare(b.key);
  });

  const primary = sorted[0];
  const primaryLabel = primary?.label?.trim() || 'Shared spot';
  const totalCount = items.length;
  const extraCount = Math.max(0, totalCount - 1);

  // Pick up to 3 preview items prioritizing kind diversity (member, place, video) first.
  const previewPicked: ClusterableMapItem<TMeta>[] = [];
  const usedKeys = new Set<string>();
  const previewOrder: MapClusterItemKind[] = ['member', 'place', 'video'];
  for (const kind of previewOrder) {
    const match = sorted.find((item) => item.kind === kind && !usedKeys.has(item.key));
    if (match) {
      previewPicked.push(match);
      usedKeys.add(match.key);
    }
  }
  for (const item of sorted) {
    if (previewPicked.length >= 3) break;
    if (!usedKeys.has(item.key)) {
      previewPicked.push(item);
      usedKeys.add(item.key);
    }
  }

  const previewItems: MapClusterPreviewItem[] = previewPicked.slice(0, 3).map((item) => ({
    key: item.key,
    kind: item.kind,
    label: item.label,
    previewColor: item.previewColor,
    previewAvatarUrl: item.previewAvatarUrl,
  }));

  const ariaLabel =
    totalCount <= 1
      ? primaryLabel
      : `${primaryLabel} and ${extraCount} nearby ${extraCount === 1 ? 'item' : 'items'}`;

  return {
    primaryLabel,
    extraCount,
    totalCount,
    ariaLabel,
    counts,
    previewItems,
  };
}

/**
 * Groups screen-overlapping interactive markers (places, members, video moments)
 * into deterministic clusters with hub coordinates and spiderfy layout offsets.
 */
export function computeScreenSpaceClusters<TMeta>(
  items: readonly ClusterableMapItem<TMeta>[],
  options: ScreenSpaceClusterOptions = {},
): MapClusterGroup<TMeta>[] {
  const thresholdPx = options.thresholdPx ?? DEFAULT_CLUSTER_THRESHOLD_PX;
  const validItems = items.filter((item) =>
    isFiniteCoord(item.latitude, item.longitude, item.screen),
  );

  // Deterministic ordering so Place hubs anchor nearby co-located members/videos cleanly.
  const ordered = [...validItems].sort((a, b) => {
    const kindDiff = KIND_SEED_PRIORITY[b.kind] - KIND_SEED_PRIORITY[a.kind];
    if (kindDiff !== 0) return kindDiff;
    const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (priorityDiff !== 0) return priorityDiff;
    return a.key.localeCompare(b.key);
  });

  interface WorkingCluster {
    seedScreen: ScreenPoint;
    items: ClusterableMapItem<TMeta>[];
  }

  const working: WorkingCluster[] = [];
  for (const item of ordered) {
    let bestCluster: WorkingCluster | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const candidate of working) {
      const dist = Math.hypot(
        item.screen.x - candidate.seedScreen.x,
        item.screen.y - candidate.seedScreen.y,
      );
      if (dist <= thresholdPx && dist < bestDist) {
        bestDist = dist;
        bestCluster = candidate;
      }
    }
    if (bestCluster) {
      bestCluster.items.push(item);
    } else {
      working.push({
        seedScreen: { x: item.screen.x, y: item.screen.y },
        items: [item],
      });
    }
  }

  const groups: MapClusterGroup<TMeta>[] = working.map((cluster) => {
    const clusterItems = [...cluster.items].sort((a, b) => {
      const kindDiff = KIND_SEED_PRIORITY[b.kind] - KIND_SEED_PRIORITY[a.kind];
      if (kindDiff !== 0) return kindDiff;
      const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
      if (priorityDiff !== 0) return priorityDiff;
      return a.key.localeCompare(b.key);
    });

    const summary = summarizeClusterItems(clusterItems);
    const singlePlace =
      summary.counts.place === 1 ? clusterItems.find((i) => i.kind === 'place') : undefined;

    let anchorLatitude: number;
    let anchorLongitude: number;
    let anchorScreen: ScreenPoint;

    if (singlePlace) {
      anchorLatitude = singlePlace.latitude;
      anchorLongitude = singlePlace.longitude;
      anchorScreen = { x: singlePlace.screen.x, y: singlePlace.screen.y };
    } else {
      const len = clusterItems.length;
      anchorLatitude = clusterItems.reduce((acc, i) => acc + i.latitude, 0) / len;
      anchorLongitude = clusterItems.reduce((acc, i) => acc + i.longitude, 0) / len;
      anchorScreen = {
        x: clusterItems.reduce((acc, i) => acc + i.screen.x, 0) / len,
        y: clusterItems.reduce((acc, i) => acc + i.screen.y, 0) / len,
      };
    }

    const clusterId = clusterItems
      .map((i) => i.key)
      .sort()
      .join('|');

    const offsets = computeSpiderfyOffsets(clusterItems.length, options);

    return {
      clusterId,
      isCluster: clusterItems.length > 1,
      items: clusterItems,
      anchorLatitude,
      anchorLongitude,
      anchorScreen,
      offsets,
      summary,
    };
  });

  return groups.sort((a, b) => a.clusterId.localeCompare(b.clusterId));
}

export function findClusterByMemberKeys<TMeta>(
  clusters: readonly MapClusterGroup<TMeta>[],
  memberKeys: ReadonlySet<string>,
): MapClusterGroup<TMeta> | null {
  if (memberKeys.size === 0) return null;
  let best: MapClusterGroup<TMeta> | null = null;
  let bestOverlap = 0;
  for (const cluster of clusters) {
    if (!cluster.isCluster) continue;
    let overlap = 0;
    for (const item of cluster.items) {
      if (memberKeys.has(item.key)) overlap += 1;
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = cluster;
    }
  }
  return best;
}
