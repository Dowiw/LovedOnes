import { WORLD_LAND_GEOJSON } from './data/world-land-110m.js';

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

export const CLUSTER_GEO_MAX_RADIUS_METERS: Record<ClusterGeoPlaceKind, number> = {
  country: 600_000,
  region: 220_000,
  locality: 60_000,
  neighborhood: 12_000,
};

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
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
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
 * the zoom-tier buckets matching the map style.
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
 * - Falls back cleanly to the cluster's existing `fallbackLabel` when no match exists.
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
