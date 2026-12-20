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
