import {
  computeScreenSpaceClusters,
  DEFAULT_CLUSTER_THRESHOLD_PX,
  type ClusterableMapItem,
  type MapClusterGroup,
  type ScreenPoint,
} from '@loved-ones/shared';

export interface MobileCameraSnapshot {
  center: [number, number];
  zoom: number;
  bearing?: number;
}

const TILE_SIZE = 512;

function lngToWorldX(lng: number, scale: number): number {
  return ((lng + 180) / 360) * scale;
}

function latToWorldY(lat: number, scale: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (0.5 - Math.log((1 + Math.sin(rad)) / (1 - Math.sin(rad))) / (4 * Math.PI)) * scale;
}

/**
 * Pure Web Mercator projection from `(lng, lat)` to viewport pixels around `camera.center` at `camera.zoom`.
 */
export function projectCoordToScreen(
  lng: number,
  lat: number,
  camera: MobileCameraSnapshot,
  viewport: { width: number; height: number },
): ScreenPoint {
  const scale = TILE_SIZE * Math.pow(2, camera.zoom);
  const cx = lngToWorldX(camera.center[0], scale);
  const cy = latToWorldY(camera.center[1], scale);
  const px = lngToWorldX(lng, scale);
  const py = latToWorldY(lat, scale);

  let dx = px - cx;
  // Shortest wrap around antimeridian
  if (dx > scale / 2) dx -= scale;
  if (dx < -scale / 2) dx += scale;
  const dy = py - cy;

  const bearingRad = -((camera.bearing ?? 0) * Math.PI) / 180;
  const cos = Math.cos(bearingRad);
  const sin = Math.sin(bearingRad);

  return {
    x: viewport.width / 2 + (dx * cos - dy * sin),
    y: viewport.height / 2 + (dx * sin + dy * cos),
  };
}

export interface MobileClusterBounds {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
  hasSpread: boolean;
}

/**
 * Decides whether tapping a cluster should Zoom-to-Spread (items physically separated)
 * or open the Phone Card Strip directly (items genuinely co-located or already zoomed in).
 */
export function computeClusterSpreadBounds(
  cluster: MapClusterGroup,
  currentZoom: number,
): MobileClusterBounds {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const item of cluster.items) {
    if (item.longitude < minLon) minLon = item.longitude;
    if (item.longitude > maxLon) maxLon = item.longitude;
    if (item.latitude < minLat) minLat = item.latitude;
    if (item.latitude > maxLat) maxLat = item.latitude;
  }

  const lonSpan = maxLon - minLon;
  const latSpan = maxLat - minLat;
  const hasSpread = currentZoom < 15.8 && (lonSpan > 0.00045 || latSpan > 0.00045);

  return { minLon, minLat, maxLon, maxLat, hasSpread };
}

export function buildMobileScreenClusters(
  rawItems: ReadonlyArray<Omit<ClusterableMapItem, 'screen'>>,
  camera: MobileCameraSnapshot,
  viewport: { width: number; height: number },
  thresholdPx = DEFAULT_CLUSTER_THRESHOLD_PX,
): MapClusterGroup[] {
  if (rawItems.length === 0) return [];
  const safeWidth = viewport.width > 0 ? viewport.width : 390;
  const safeHeight = viewport.height > 0 ? viewport.height : 844;

  const projected: ClusterableMapItem[] = rawItems.map((item) => ({
    ...item,
    screen: projectCoordToScreen(item.longitude, item.latitude, camera, {
      width: safeWidth,
      height: safeHeight,
    }),
  }));

  return computeScreenSpaceClusters(projected, { thresholdPx });
}

export interface AnimatedClusterSlot {
  slotId: string;
  cluster: MapClusterGroup;
  fromLng: number;
  fromLat: number;
  toLng: number;
  toLat: number;
  bumpNonce: number;
  isGhost: boolean;
  /** Monotonic transition counter so React triggers a glide only when target or role changed. */
  transitionId: number;
}

function sharedKeyCount(a: MapClusterGroup, b: MapClusterGroup): number {
  const keysA = new Set(a.items.map((i) => i.key));
  let count = 0;
  for (const item of b.items) {
    if (keysA.has(item.key)) count += 1;
  }
  return count;
}

/**
 * 3-pass reconciler matching desktop web's smooth blob-merging cluster pills:
 * - Pass A: exact `clusterId` reuse
 * - Pass B: overlapping-member reuse + smooth glide + bump when count changes
 * - Pass C: split pills originate at their parent cluster anchor
 * - Pass D: absorbed pills become transient shrinking/fading ghost slots gliding into target
 */
export function reconcileAnimatedClusters(
  prevSlots: readonly AnimatedClusterSlot[],
  nextClusters: readonly MapClusterGroup[],
  options: { nextTransitionId: number; reducedMotion?: boolean; maxGhosts?: number },
): AnimatedClusterSlot[] {
  const activePrev = prevSlots.filter((s) => !s.isGhost);
  const usedPrev = new Set<AnimatedClusterSlot>();
  const matchedNext = new Set<number>();
  const result: AnimatedClusterSlot[] = [];
  const { nextTransitionId, reducedMotion = false, maxGhosts = 16 } = options;

  // Pass A: exact clusterId match
  for (let i = 0; i < nextClusters.length; i++) {
    const next = nextClusters[i];
    const match = activePrev.find(
      (p) => !usedPrev.has(p) && p.cluster.clusterId === next.clusterId,
    );
    if (!match) continue;
    usedPrev.add(match);
    matchedNext.add(i);
    const moved =
      Math.abs(next.anchorLongitude - match.toLng) >= 1e-6 ||
      Math.abs(next.anchorLatitude - match.toLat) >= 1e-6;
    const countChanged = next.items.length !== match.cluster.items.length;
    result.push({
      slotId: match.slotId,
      cluster: next,
      fromLng: match.toLng,
      fromLat: match.toLat,
      toLng: next.anchorLongitude,
      toLat: next.anchorLatitude,
      bumpNonce: countChanged ? match.bumpNonce + 1 : match.bumpNonce,
      isGhost: false,
      transitionId: moved ? nextTransitionId : match.transitionId,
    });
  }

  // Pass B: reuse unmatched previous pill sharing the most members (closest tie-break)
  for (let i = 0; i < nextClusters.length; i++) {
    if (matchedNext.has(i)) continue;
    const next = nextClusters[i];
    let best: AnimatedClusterSlot | null = null;
    let bestOverlap = 0;
    let bestDist = Infinity;

    for (const prev of activePrev) {
      if (usedPrev.has(prev)) continue;
      const overlap = sharedKeyCount(prev.cluster, next);
      if (overlap === 0) continue;
      const dist = Math.hypot(
        next.anchorLongitude - prev.toLng,
        next.anchorLatitude - prev.toLat,
      );
      if (overlap > bestOverlap || (overlap === bestOverlap && dist < bestDist)) {
        best = prev;
        bestOverlap = overlap;
        bestDist = dist;
      }
    }

    if (!best) continue;
    usedPrev.add(best);
    matchedNext.add(i);
    result.push({
      slotId: best.slotId,
      cluster: next,
      fromLng: best.toLng,
      fromLat: best.toLat,
      toLng: next.anchorLongitude,
      toLat: next.anchorLatitude,
      bumpNonce: best.bumpNonce + 1,
      isGhost: false,
      transitionId: nextTransitionId,
    });
  }

  // Pass C: newly split pills emerge from their parent cluster anchor
  for (let i = 0; i < nextClusters.length; i++) {
    if (matchedNext.has(i)) continue;
    const next = nextClusters[i];
    let originLng = next.anchorLongitude;
    let originLat = next.anchorLatitude;
    let bestOverlap = 0;

    if (!reducedMotion && activePrev.length > 0) {
      for (const prev of activePrev) {
        const overlap = sharedKeyCount(prev.cluster, next);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          originLng = prev.toLng;
          originLat = prev.toLat;
        }
      }
    }

    result.push({
      slotId: `slot-${next.clusterId}-${nextTransitionId}-${i}`,
      cluster: next,
      fromLng: originLng,
      fromLat: originLat,
      toLng: next.anchorLongitude,
      toLat: next.anchorLatitude,
      // Fresh Pass C split pills pop in via their own mount animation; keeping
      // bumpNonce at 0 avoids triggering an immediate stopAnimation() on mount.
      bumpNonce: 0,
      isGhost: false,
      transitionId: nextTransitionId,
    });
  }

  // Pass D: absorbed pills glide into the winning cluster and fade/shrink out
  if (!reducedMotion && nextClusters.length > 0) {
    let ghostCount = 0;
    for (const prev of activePrev) {
      if (usedPrev.has(prev) || ghostCount >= maxGhosts) continue;
      let target: MapClusterGroup | null = null;
      let bestOverlap = 0;
      let bestDist = Infinity;

      for (const next of nextClusters) {
        const overlap = sharedKeyCount(prev.cluster, next);
        const dist = Math.hypot(
          next.anchorLongitude - prev.toLng,
          next.anchorLatitude - prev.toLat,
        );
        if (dist > 2) continue;
        if (overlap > bestOverlap || (overlap === bestOverlap && dist < bestDist)) {
          target = next;
          bestOverlap = overlap;
          bestDist = dist;
        }
      }

      if (!target) continue;
      ghostCount += 1;
      result.push({
        slotId: `ghost-${prev.slotId}-${nextTransitionId}`,
        cluster: prev.cluster,
        fromLng: prev.toLng,
        fromLat: prev.toLat,
        toLng: target.anchorLongitude,
        toLat: target.anchorLatitude,
        bumpNonce: prev.bumpNonce,
        isGhost: true,
        transitionId: nextTransitionId,
      });
    }
  }

  return result;
}
