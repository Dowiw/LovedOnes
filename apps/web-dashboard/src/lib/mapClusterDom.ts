import {
  findClusterByMemberKeys,
  haversineMeters,
  isSafeAvatarUrl,
  isSafeHexColor,
  WORLD_LAND_GEOJSON,
  type MapClusterGroup,
  type MapClusterItemKind,
  type ScreenPoint,
} from '@loved-ones/shared';

export const CLUSTER_SPREAD_MAX_ZOOM = 18;
export const CLUSTER_COLOCATED_SPAN_METERS = 18;
export const CLUSTER_ZOOM_EPSILON = 0.25;
export const MAX_CAMERA_BREADCRUMBS = 5;

export interface ClusterSectionMeta {
  kind: MapClusterItemKind;
  title: string;
  singular: string;
  plural: string;
}

export const CLUSTER_SECTION_META: readonly ClusterSectionMeta[] = [
  { kind: 'member', title: 'People', singular: 'Person', plural: 'People' },
  { kind: 'video', title: 'Moments', singular: 'Moment', plural: 'Moments' },
  { kind: 'place', title: 'Places', singular: 'Place', plural: 'Places' },
];

export interface ClusterItemDisplayMeta {
  subtitle: string;
  badge: string;
  accentColor?: string | null;
  avatarUrl?: string | null;
  isFuzzed?: boolean;
}

export interface ClusterSectionGroup<TMeta = unknown> extends ClusterSectionMeta {
  items: Array<MapClusterGroup<TMeta>['items'][number]>;
}

export interface OpenClusterState {
  clusterId: string;
  memberKeys: Set<string>;
}

export interface OpenClusterPlan {
  openCluster: MapClusterGroup | null;
  nextOpenState: OpenClusterState | null;
  collapsedClusters: MapClusterGroup[];
  singletons: MapClusterGroup[];
  autoRevealHandled: boolean;
}

export interface ClusterGeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  spanMeters: number;
}

export type ClusterGeoPlaceKind = 'country' | 'region' | 'locality' | 'neighborhood';

export interface ClusterGeoCandidate {
  kind: ClusterGeoPlaceKind;
  label: string;
  /** Great-circle distance from the cluster anchor in meters (projection-independent). */
  distanceMeters: number;
}

export interface ResolvedClusterLabel {
  label: string;
  heading: string;
  isGeographic: boolean;
  kind: ClusterGeoPlaceKind | 'place' | 'fallback';
}

export interface CameraBreadcrumb {
  center: [number, number];
  zoom: number;
  bearing: number;
  label: string;
}

export interface ClusterPillHandlers {
  isOpen?: boolean;
  displayLabel?: string;
  onClick: (cluster: MapClusterGroup) => void;
}

interface CountryPolygonEntry {
  name: string;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly [number, number]>>>;
}

let cachedCountryPolygons: CountryPolygonEntry[] | null = null;

function buildCountryPolygonIndex(): CountryPolygonEntry[] {
  if (cachedCountryPolygons) return cachedCountryPolygons;
  const entries: CountryPolygonEntry[] = [];
  for (const feature of WORLD_LAND_GEOJSON.features) {
    const rawName = (feature.properties as { n?: unknown } | null | undefined)?.n;
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name || !feature.geometry) continue;

    const geom = feature.geometry as {
      type?: string;
      coordinates?: unknown;
    };
    let polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly [number, number]>>> = [];
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      polygons = [geom.coordinates as ReadonlyArray<ReadonlyArray<readonly [number, number]>>];
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      polygons = geom.coordinates as ReadonlyArray<
        ReadonlyArray<ReadonlyArray<readonly [number, number]>>
      >;
    } else {
      continue;
    }

    let minLon = Number.POSITIVE_INFINITY;
    let maxLon = Number.NEGATIVE_INFINITY;
    let minLat = Number.POSITIVE_INFINITY;
    let maxLat = Number.NEGATIVE_INFINITY;
    for (const poly of polygons) {
      const outer = poly[0];
      if (!outer) continue;
      for (const coord of outer) {
        const lon = coord[0];
        const lat = coord[1];
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) continue;
    entries.push({ name, minLon, maxLon, minLat, maxLat, polygons });
  }
  cachedCountryPolygons = entries;
  return entries;
}

function isPointInLinearRing(
  lon: number,
  lat: number,
  ring: ReadonlyArray<readonly [number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Offline, collision-free point-in-polygon country lookup against bundled
 * Natural Earth 110m polygons (`WORLD_LAND_GEOJSON`).
 */
export function findCountryAtCoordinates(latitude: number, longitude: number): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90) return null;
  let lon = longitude % 360;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;

  const entries = buildCountryPolygonIndex();
  for (const entry of entries) {
    if (
      lon < entry.minLon ||
      lon > entry.maxLon ||
      latitude < entry.minLat ||
      latitude > entry.maxLat
    ) {
      continue;
    }
    for (const poly of entry.polygons) {
      const outer = poly[0];
      if (!outer || !isPointInLinearRing(lon, latitude, outer)) continue;
      let inHole = false;
      for (let h = 1; h < poly.length; h++) {
        const hole = poly[h];
        if (hole && isPointInLinearRing(lon, latitude, hole)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return entry.name;
    }
  }
  return null;
}

/**
 * Normalizes a Protomaps `places` source-layer `kind` property into one of
 * the zoom-tier buckets matching `infra/tiles/style.json`.
 */
export function normalizeProtomapsPlaceKind(rawKind: unknown): ClusterGeoPlaceKind | null {
  if (typeof rawKind !== 'string') return null;
  const k = rawKind.trim().toLowerCase();
  if (!k) return null;
  if (k === 'country') return 'country';
  if (k === 'region' || k === 'state' || k === 'macroregion') return 'region';
  if (k === 'locality' || k === 'city' || k === 'town') return 'locality';
  return 'neighborhood';
}

/**
 * Returns preferred geographic label granularity from broadest to narrowest
 * for the current zoom level.
 */
export function getPreferredGeoKindsForZoom(zoom: number): readonly ClusterGeoPlaceKind[] {
  if (!Number.isFinite(zoom) || zoom < 6) {
    return ['country', 'region', 'locality'];
  }
  if (zoom < 9.5) {
    return ['region', 'locality', 'country'];
  }
  if (zoom < 13.5) {
    return ['locality', 'region', 'neighborhood'];
  }
  return ['neighborhood', 'locality'];
}

/**
 * Picks the smartest cluster label for the current zoom level:
 * - At street zoom (`>= 16`) with a non-fuzzed saved Place inside, uses the Place name.
 * - Otherwise prefers the closest geographic feature matching the zoom tier (`country` ->
 *   `region` -> `locality` -> `neighborhood`), keeping fuzzy-only clusters broad.
 * - Falls back cleanly to the cluster's existing `primaryLabel` when no match exists.
 */
export function pickZoomAwareClusterLabel(params: {
  zoom: number;
  fallbackLabel: string;
  hasPlaceInCluster: boolean;
  placeLabel?: string | null;
  countryName?: string | null;
  candidates: readonly ClusterGeoCandidate[];
  onlyFuzzed?: boolean;
}): ResolvedClusterLabel {
  const cleanPlace = params.placeLabel?.trim() || '';
  const cleanCountry = params.countryName?.trim() || '';
  const canUsePlace = !params.onlyFuzzed && params.hasPlaceInCluster && cleanPlace.length > 0;

  if (canUsePlace && params.zoom >= 16) {
    return {
      label: cleanPlace,
      heading: `At ${cleanPlace}`,
      isGeographic: false,
      kind: 'place',
    };
  }

  const preferredOrder = getPreferredGeoKindsForZoom(params.zoom);
  for (const preferredKind of preferredOrder) {
    if (preferredKind === 'country' && cleanCountry.length > 0) {
      return {
        label: cleanCountry,
        heading: `At ${cleanCountry}`,
        isGeographic: true,
        kind: 'country',
      };
    }
    let best: ClusterGeoCandidate | null = null;
    for (const candidate of params.candidates) {
      if (candidate.kind !== preferredKind) continue;
      if (!candidate.label.trim()) continue;
      if (!best || candidate.distanceMeters < best.distanceMeters) {
        best = candidate;
      }
    }
    if (best) {
      const clean = best.label.trim();
      return {
        label: clean,
        heading: `At ${clean}`,
        isGeographic: true,
        kind: preferredKind,
      };
    }
  }

  if (cleanCountry.length > 0) {
    return {
      label: cleanCountry,
      heading: `At ${cleanCountry}`,
      isGeographic: true,
      kind: 'country',
    };
  }

  if (canUsePlace) {
    return {
      label: cleanPlace,
      heading: `At ${cleanPlace}`,
      isGeographic: false,
      kind: 'place',
    };
  }

  const fallback = params.fallbackLabel.trim() || 'Shared spot';
  return {
    label: fallback,
    heading: fallback,
    isGeographic: false,
    kind: 'fallback',
  };
}

/**
 * Formats a concise human-readable label for a saved camera zoom breadcrumb
 * before drilling into a cluster (e.g. "World", "City", "Area").
 */
export function formatZoomBreadcrumbLabel(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom < 5.5) return 'World';
  if (zoom < 9.5) return 'Region';
  if (zoom < 13.5) return 'City';
  return 'Area';
}

/**
 * Groups cluster items into canonical UI sections (`People`, `Moments`, `Places`),
 * omitting empty sections.
 */
export function groupClusterItemsBySection<TMeta>(
  items: readonly MapClusterGroup<TMeta>['items'][number][],
): ClusterSectionGroup<TMeta>[] {
  return CLUSTER_SECTION_META.map((meta) => ({
    ...meta,
    items: items.filter((item) => item.kind === meta.kind),
  })).filter((group) => group.items.length > 0);
}

/**
 * Builds a concise summary string from grouped cluster sections
 * (e.g. "1 Person · 1 Moment" or "4 People · 2 Moments · 1 Place").
 */
export function formatClusterSectionSummary<TMeta>(
  groups: readonly ClusterSectionGroup<TMeta>[],
): string {
  return groups
    .map((g) => `${g.items.length} ${g.items.length === 1 ? g.singular : g.plural}`)
    .join(' · ');
}

/**
 * Selects a compact, balanced preview across `People`, `Moments`, and `Places`
 * so crowded desktop popovers represent every present section while offering
 * a "View all (N)" overflow action.
 */
export function selectBalancedClusterPreview<TMeta>(
  groups: readonly ClusterSectionGroup<TMeta>[],
  maxRows?: number,
): {
  pickedByKind: Map<MapClusterItemKind, ClusterSectionGroup<TMeta>['items']>;
  pickedCount: number;
  totalCount: number;
  hiddenCount: number;
} {
  const totalCount = groups.reduce((acc, g) => acc + g.items.length, 0);
  const limit = maxRows ?? (groups.length >= 3 ? 3 : 4);
  const pickedByKind = new Map<MapClusterItemKind, ClusterSectionGroup<TMeta>['items']>(
    groups.map((g) => [g.kind, []]),
  );

  if (totalCount <= limit) {
    for (const g of groups) {
      pickedByKind.set(g.kind, [...g.items]);
    }
    return { pickedByKind, pickedCount: totalCount, totalCount, hiddenCount: 0 };
  }

  let pickedCount = 0;
  // Pass 1: guarantee 1 lead item per present section.
  for (const g of groups) {
    if (pickedCount < limit && g.items[0]) {
      pickedByKind.get(g.kind)!.push(g.items[0]);
      pickedCount += 1;
    }
  }
  // Pass 2: fill any remaining slot(s) in People -> Moments -> Places order.
  for (const g of groups) {
    for (let i = 1; i < g.items.length && pickedCount < limit; i += 1) {
      pickedByKind.get(g.kind)!.push(g.items[i]);
      pickedCount += 1;
    }
  }

  return {
    pickedByKind,
    pickedCount,
    totalCount,
    hiddenCount: Math.max(0, totalCount - pickedCount),
  };
}

/**
 * Computes the geographic bounding box and diagonal span in meters for a cluster's items.
 */
export function computeClusterGeoBounds<TMeta>(
  items: readonly MapClusterGroup<TMeta>['items'][number][],
): ClusterGeoBounds | null {
  if (items.length === 0) return null;
  let minLat = items[0].latitude;
  let maxLat = items[0].latitude;
  let minLng = items[0].longitude;
  let maxLng = items[0].longitude;
  for (let i = 1; i < items.length; i += 1) {
    const it = items[i];
    if (it.latitude < minLat) minLat = it.latitude;
    if (it.latitude > maxLat) maxLat = it.latitude;
    if (it.longitude < minLng) minLng = it.longitude;
    if (it.longitude > maxLng) maxLng = it.longitude;
  }
  const spanMeters = haversineMeters(minLat, minLng, maxLat, maxLng);
  return { minLat, maxLat, minLng, maxLng, spanMeters };
}

/**
 * Determines whether clicking a cluster pill should zoom in to separate spatially
 * distinct pins, or open the persistent grouped Popover / Card Strip directly
 * because the items are already co-located or at maximum spread zoom.
 */
export function shouldZoomToSpreadCluster<TMeta>(
  cluster: Pick<MapClusterGroup<TMeta>, 'items'>,
  currentZoom: number,
  options: { maxSpreadZoom?: number; colocatedSpanMeters?: number } = {},
): boolean {
  if (cluster.items.length <= 1) return false;
  const maxSpreadZoom = options.maxSpreadZoom ?? CLUSTER_SPREAD_MAX_ZOOM;
  const colocatedSpanMeters = options.colocatedSpanMeters ?? CLUSTER_COLOCATED_SPAN_METERS;
  if (currentZoom >= maxSpreadZoom - CLUSTER_ZOOM_EPSILON) return false;
  const bounds = computeClusterGeoBounds(cluster.items);
  if (!bounds) return false;
  return bounds.spanMeters > colocatedSpanMeters;
}

/**
 * Keeps an open persistent cluster matched across small GPS updates and clears it
 * automatically once zooming separates its items into standalone pins.
 */
export function resolveOpenCluster(
  clusters: readonly MapClusterGroup[],
  currentOpen: OpenClusterState | null,
  autoRevealKey: string | null,
): OpenClusterPlan {
  let openCluster: MapClusterGroup | null = null;
  let nextOpenState: OpenClusterState | null = null;
  let autoRevealHandled = false;

  if (autoRevealKey) {
    const targetCluster = clusters.find((c) =>
      c.items.some((item) => item.key === autoRevealKey),
    );
    if (targetCluster) {
      autoRevealHandled = true;
      if (targetCluster.isCluster) {
        openCluster = targetCluster;
        nextOpenState = {
          clusterId: targetCluster.clusterId,
          memberKeys: new Set(targetCluster.items.map((i) => i.key)),
        };
      }
    }
  }

  if (!openCluster && currentOpen && !autoRevealHandled) {
    const matched = findClusterByMemberKeys(clusters, currentOpen.memberKeys);
    if (matched) {
      openCluster = matched;
      nextOpenState = {
        clusterId: matched.clusterId,
        memberKeys: new Set(matched.items.map((i) => i.key)),
      };
    }
  }

  const collapsedClusters: MapClusterGroup[] = [];
  const singletons: MapClusterGroup[] = [];
  for (const group of clusters) {
    if (!group.isCluster) {
      singletons.push(group);
    } else {
      collapsedClusters.push(group);
    }
  }

  return {
    openCluster,
    nextOpenState,
    collapsedClusters,
    singletons,
    autoRevealHandled,
  };
}

/**
 * Computes safe screen coordinates for a desktop anchored cluster popover,
 * preferring the right side of the pill and flipping left near the viewport edge.
 */
export function computeAnchoredPopoverPosition(
  anchor: ScreenPoint,
  container: { width: number; height: number },
  popover: { width: number; height: number },
  options: {
    pillGapX?: number;
    edgeMargin?: number;
    topSafeMargin?: number;
    bottomSafeMargin?: number;
  } = {},
): { left: number; top: number; side: 'right' | 'left' } {
  const pillGapX = options.pillGapX ?? 26;
  const edgeMargin = options.edgeMargin ?? 14;
  const topSafeMargin = options.topSafeMargin ?? 16;
  const bottomSafeMargin = options.bottomSafeMargin ?? 76;

  const fitsRight = anchor.x + pillGapX + popover.width <= container.width - edgeMargin;
  const fitsLeft = anchor.x - pillGapX - popover.width >= edgeMargin;
  const side: 'right' | 'left' = fitsRight || !fitsLeft ? 'right' : 'left';

  const rawLeft = side === 'right' ? anchor.x + pillGapX : anchor.x - pillGapX - popover.width;
  const maxLeft = Math.max(edgeMargin, container.width - popover.width - edgeMargin);
  const left = Math.round(Math.min(Math.max(rawLeft, edgeMargin), maxLeft));

  const rawTop = anchor.y - Math.round(popover.height * 0.4);
  const maxTop = Math.max(topSafeMargin, container.height - popover.height - bottomSafeMargin);
  const top = Math.round(Math.min(Math.max(rawTop, topSafeMargin), maxTop));

  return { left, top, side };
}

/**
 * Builds the click-to-toggle cluster stack pill marker element showing up to 3
 * diverse mini-previews (member avatar/dot, Place geofence dot, Moment tile),
 * primary label, and `+N` badge.
 */
export function createCollapsedClusterElement(
  cluster: MapClusterGroup,
  handlers: ClusterPillHandlers,
): HTMLDivElement {
  // Keep `position: absolute` (no Tailwind `relative`) and no animated `transform` on the root
  // MapLibre marker element so `translate(-50%, -50%) translate(x, y)` never shifts off-anchor.
  const root = document.createElement('div');
  root.className = 'cursor-pointer select-none';
  root.style.zIndex = handlers.isOpen ? '36' : '25';

  const resolvedLabel = handlers.displayLabel?.trim() || cluster.summary.primaryLabel;
  const resolvedAria =
    cluster.summary.totalCount <= 1
      ? resolvedLabel
      : `${resolvedLabel} and ${cluster.summary.extraCount} nearby ${cluster.summary.extraCount === 1 ? 'item' : 'items'}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('data-lo-marker', 'cluster');
  btn.setAttribute('data-lo-cluster-pill', '1');
  btn.setAttribute('aria-label', resolvedAria);
  btn.setAttribute('aria-expanded', handlers.isOpen ? 'true' : 'false');
  btn.title = `${resolvedAria} — click to zoom or view`;
  btn.className = handlers.isOpen
    ? 'lo-cluster-pill-in group relative flex max-w-[200px] sm:max-w-[235px] items-center gap-1.5 rounded-full border border-zinc-950 bg-zinc-950 py-1 pl-1 pr-1.5 text-white shadow-[0_12px_28px_rgba(9,9,11,0.34)] backdrop-blur-xl transition-transform duration-150 ease-out hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
    : 'lo-cluster-pill-in group relative flex max-w-[200px] sm:max-w-[235px] items-center gap-1.5 rounded-full border border-zinc-200/95 bg-white/95 py-1 pl-1 pr-1.5 text-zinc-950 shadow-[0_10px_26px_rgba(9,9,11,0.22)] backdrop-blur-xl transition-transform duration-150 ease-out hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-50';

  const stack = document.createElement('div');
  stack.className = 'flex shrink-0 items-center -space-x-1.5';

  for (const preview of cluster.summary.previewItems) {
    if (preview.kind === 'member') {
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center overflow-hidden rounded-full border-[1.5px] border-white bg-zinc-900 text-[9px] font-bold text-white shadow-sm dark:border-zinc-900';
      const safeColor = isSafeHexColor(preview.previewColor) ? preview.previewColor : '#10b981';
      const safeAvatar = isSafeAvatarUrl(preview.previewAvatarUrl)
        ? preview.previewAvatarUrl
        : null;
      if (safeAvatar) {
        const img = document.createElement('img');
        img.src = safeAvatar;
        img.alt = preview.label;
        img.className = 'h-full w-full object-cover';
        img.onerror = () => {
          img.remove();
          chip.style.backgroundColor = safeColor;
          chip.textContent = preview.label.slice(0, 1).toUpperCase();
        };
        chip.appendChild(img);
      } else {
        chip.style.backgroundColor = safeColor;
        chip.textContent = preview.label.slice(0, 1).toUpperCase();
      }
      stack.appendChild(chip);
    } else if (preview.kind === 'place') {
      const safeColor = isSafeHexColor(preview.previewColor) ? preview.previewColor : '#0d9488';
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center rounded-full border-[1.5px] border-dashed bg-white shadow-sm dark:bg-zinc-900';
      chip.style.borderColor = safeColor;
      const dot = document.createElement('span');
      dot.className = 'h-2 w-2 rounded-full';
      dot.style.backgroundColor = safeColor;
      chip.appendChild(dot);
      stack.appendChild(chip);
    } else {
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center rounded-md border-[1.5px] border-white bg-zinc-900 text-white shadow-sm dark:border-zinc-800';
      chip.innerHTML =
        '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v14l11-7-11-7z"/></svg>';
      stack.appendChild(chip);
    }
  }

  const labelEl = document.createElement('span');
  labelEl.className = 'min-w-0 truncate text-[11px] font-semibold leading-tight';
  labelEl.textContent = resolvedLabel;

  const badgeEl = document.createElement('span');
  badgeEl.className = handlers.isOpen
    ? 'shrink-0 rounded-full bg-white/20 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-white dark:bg-zinc-950/15 dark:text-zinc-950'
    : 'shrink-0 rounded-full bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-white dark:bg-zinc-100 dark:text-zinc-950';
  badgeEl.textContent = `+${cluster.summary.extraCount}`;

  btn.append(stack, labelEl, badgeEl);

  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    handlers.onClick(cluster);
  });

  root.appendChild(btn);
  return root;
}
