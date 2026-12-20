'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { PMTiles, Protocol } from 'pmtiles';
import {
  buildExternalMapsUrls,
  buildGeodesicCircleRing,
  buildSolarTerminatorGeoJson,
  buildTrailGeoJsonFeatures,
  computeScreenSpaceClusters,
  DEFAULT_EXACT_HALO_COLOR,
  DEFAULT_FUZZ_CIRCLE_COLOR,
  DEFAULT_FUZZED_HALO_COLOR,
  FUZZED_AREA_RADIUS_METERS,
  haversineMeters,
  hexToRgba,
  isSafeAvatarUrl,
  isSafeHexColor,
  resolveMemberPresenceStatus,
  resolveTrailPointDetails,
  TRAIL_ACTIVITY_META,
  WORLD_LAND_GEOJSON,
  type ActivityColorsMap,
  type ClusterableMapItem,
  type GroupPlace,
  type LocationBroadcast,
  type LocationVideoSnippet,
  type MapClusterGroup,
  type MapRegion,
  type MatchedUserTrail,
  type SavedMapViewport,
  type TimelapseFrame,
  type TrailActivityMode,
  type TrailDisplayMode,
  type TrailTripSummary,
} from '@loved-ones/shared';
import {
  filterGroupLocationVideos,
  getLocationVideoStreamUrl,
  getServiceBaseUrls,
  resolveLocationVideoStreamGroupId,
} from '@/lib/api';
import { ClusterOverlay } from '@/components/ClusterOverlay';
import {
  CLUSTER_SPREAD_MAX_ZOOM,
  computeAnchoredPopoverPosition,
  computeClusterGeoBounds,
  createClusterGhostElement,
  createCollapsedClusterElement,
  findCountryAtCoordinates,
  formatZoomBreadcrumbLabel,
  getClusterPreviewSignature,
  isPointInViewport,
  matchReusableClusterEntry,
  MAX_CAMERA_BREADCRUMBS,
  normalizeProtomapsPlaceKind,
  pickZoomAwareClusterLabel,
  resolveOpenCluster,
  shouldZoomToSpreadCluster,
  updateCollapsedClusterElement,
  type CameraBreadcrumb,
  type ClusterGeoCandidate,
  type ClusterItemDisplayMeta,
  type OpenClusterState,
  type PopoverPlacementSide,
  type ResolvedClusterLabel,
  type ScreenRect,
} from '@/lib/mapClusterDom';
import { normalizeMapStyleUrls, resolveAbsoluteStyleUrl } from '@/lib/mapStyleUrl';
import { getMapPaintOverrides, type ResolvedMapTheme } from '@/lib/mapTheme';

let pmtilesProtocolRegistered = false;
const archiveInstanceCache = new Map<string, PMTiles>();
let activeCompositeEntries: Array<{ region: MapRegion; pmtiles: PMTiles }> = [];
let hasSyncedRegions = false;

const FUZZED_ZONES_SOURCE_ID = 'lovedones-fuzzed-zones-src';
const FUZZED_ZONES_FILL_LAYER_ID = 'lovedones-fuzzed-zones-fill';
const FUZZED_ZONES_OUTLINE_LAYER_ID = 'lovedones-fuzzed-zones-outline';
const WORLD_LAND_SOURCE_ID = 'lovedones-world-land-src';
const WORLD_LAND_FILL_LAYER_ID = 'lovedones-world-land-fill';
const WORLD_LAND_BORDER_LAYER_ID = 'lovedones-world-land-border';
const TERMINATOR_SOURCE_ID = 'lovedones-terminator-src';
const TERMINATOR_NIGHT_LAYER_ID = 'lovedones-terminator-night';
const TERMINATOR_ASTRO_LAYER_ID = 'lovedones-terminator-astro';
const TERMINATOR_NAUTICAL_LAYER_ID = 'lovedones-terminator-nautical';
const TERMINATOR_CIVIL_LAYER_ID = 'lovedones-terminator-civil';
const TERMINATOR_HORIZON_LAYER_ID = 'lovedones-terminator-horizon';
const TERMINATOR_LAYER_IDS = [
  TERMINATOR_NIGHT_LAYER_ID,
  TERMINATOR_ASTRO_LAYER_ID,
  TERMINATOR_NAUTICAL_LAYER_ID,
  TERMINATOR_CIVIL_LAYER_ID,
  TERMINATOR_HORIZON_LAYER_ID,
] as const;

function getOrCreateArchive(url: string): PMTiles {
  let instance = archiveInstanceCache.get(url);
  if (!instance) {
    instance = new PMTiles(url);
    archiveInstanceCache.set(url, instance);
  }
  return instance;
}

function syncCompositeEntries(tilesBase: string, regions: MapRegion[] | undefined): void {
  if (!regions) return;
  hasSyncedRegions = true;
  activeCompositeEntries = regions
    .filter((r) => !r.isStub)
    .map((r) => ({
      region: r,
      pmtiles: getOrCreateArchive(`${tilesBase}${r.url}`),
    }));
}

function tileCoordsToBbox(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const minLon = (x / n) * 360 - 180;
  const maxLon = ((x + 1) / n) * 360 - 180;
  const latSouth = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  const latNorth = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [minLon, latSouth, maxLon, latNorth];
}

function boxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function registerCompositePmtilesProtocol(defaultTilesBase: string): void {
  if (pmtilesProtocolRegistered) return;
  const fallbackProtocol = new Protocol();

  maplibregl.addProtocol('pmtiles', async (params, abortController) => {
    const rawUrl = params.url;
    const [urlWithoutQuery, queryString] = rawUrl.split('?');
    const isCompositeUrl = urlWithoutQuery.endsWith('/tiles/region.pmtiles');
    const tileMatch = urlWithoutQuery.match(/^pmtiles:\/\/(.+)\/(\d+)\/(\d+)\/(\d+)$/);

    if (tileMatch && tileMatch[1].endsWith('/tiles/region.pmtiles')) {
      const z = Number.parseInt(tileMatch[2], 10);
      const x = Number.parseInt(tileMatch[3], 10);
      const y = Number.parseInt(tileMatch[4], 10);
      const candidates = hasSyncedRegions
        ? activeCompositeEntries
        : [
            {
              region: {
                id: 'default',
                name: 'Region',
                url: '/tiles/region.pmtiles',
                minLon: -180,
                minLat: -85,
                maxLon: 180,
                maxLat: 85,
                minZoom: 0,
                maxZoom: 15,
                sizeBytes: 0,
                isStub: false,
                isPrimary: true,
              },
              pmtiles: getOrCreateArchive(`${defaultTilesBase}/tiles/region.pmtiles`),
            },
          ];

      const tileBox = tileCoordsToBbox(z, x, y);
      for (const entry of candidates) {
        const r = entry.region;
        if (z < r.minZoom || z > r.maxZoom) continue;
        if (!boxesOverlap(tileBox, [r.minLon, r.minLat, r.maxLon, r.maxLat])) continue;
        try {
          const tile = await entry.pmtiles.getZxy(z, x, y, abortController.signal);
          abortController.signal.throwIfAborted();
          if (tile && tile.data) {
            return {
              data: new Uint8Array(tile.data),
              cacheControl: tile.cacheControl,
              expires: tile.expires,
            };
          }
        } catch (err) {
          if (abortController.signal.aborted) throw err;
        }
      }
      return { data: new Uint8Array() };
    }

    if (params.type === 'json' && isCompositeUrl) {
      const candidates = hasSyncedRegions
        ? activeCompositeEntries
        : [
            {
              region: {
                id: 'default',
                name: 'Region',
                url: '/tiles/region.pmtiles',
                minLon: -180,
                minLat: -85,
                maxLon: 180,
                maxLat: 85,
                minZoom: 0,
                maxZoom: 15,
                sizeBytes: 0,
                isStub: false,
                isPrimary: true,
              },
              pmtiles: getOrCreateArchive(`${defaultTilesBase}/tiles/region.pmtiles`),
            },
          ];

      let metadata: Record<string, unknown> | null = null;
      let maxZoom = 15;
      if (candidates.length > 0) {
        maxZoom = Math.max(15, ...candidates.map((c) => c.region.maxZoom));
        try {
          metadata = (await candidates[0].pmtiles.getMetadata()) as Record<string, unknown>;
        } catch {
          metadata = null;
        }
      }

      return {
        data: {
          tilejson: '3.0.0',
          scheme: 'xyz',
          tiles: [`${urlWithoutQuery}/{z}/{x}/{y}${queryString ? `?${queryString}` : ''}`],
          vector_layers: Array.isArray(metadata?.vector_layers) ? metadata.vector_layers : [],
          attribution: typeof metadata?.attribution === 'string' ? metadata.attribution : undefined,
          description: typeof metadata?.description === 'string' ? metadata.description : undefined,
          name: typeof metadata?.name === 'string' ? metadata.name : 'LovedOnes Basemap',
          minzoom: 0,
          maxzoom: maxZoom,
          bounds: [-180, -85.0511, 180, 85.0511],
        },
      };
    }

    return fallbackProtocol.tilev4(params, abortController);
  });

  pmtilesProtocolRegistered = true;
}

const TRAIL_SOURCE_ID = 'lovedones-trails-src';
const TRAIL_FUZZ_ZONE_FILL_ID = 'lovedones-trails-fuzz-fill';
const TRAIL_FUZZ_ZONE_LINE_ID = 'lovedones-trails-fuzz-line';
const TRAIL_LINE_LAYER_ID = 'lovedones-trails-line';
const TRAIL_DIRECT_LINE_LAYER_ID = 'lovedones-trails-direct-line';
const TRAIL_SPUR_LINE_LAYER_ID = 'lovedones-trails-spur-line';
const TRAIL_CHEVRON_LAYER_ID = 'lovedones-trails-chevrons';
const TRAIL_CHEVRON_IMAGE_ID = 'lovedones-trail-chevron';
const TRAIL_POINT_LAYER_ID = 'lovedones-trails-pts';

function distToSegmentPx(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return Math.hypot(px - qx, py - qy);
}

/**
 * Generates a 32x32 Euclidean SDF image of a north-pointing directional chevron (`^`)
 * so MapLibre renders crisp hardware-rotated arrowheads without external sprite or font fetches.
 */
function ensureTrailChevronImage(map: maplibregl.Map): void {
  if (map.hasImage(TRAIL_CHEVRON_IMAGE_ID)) return;
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const tipX = 16;
  const tipY = 10.5;
  const leftX = 9.5;
  const rightX = 22.5;
  const armY = 20.5;
  const strokeHalfWidth = 2.2;
  const sdfScale = 24;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = Math.min(
        distToSegmentPx(px, py, leftX, armY, tipX, tipY),
        distToSegmentPx(px, py, tipX, tipY, rightX, armY),
      );
      const signedDist = d - strokeHalfWidth;
      const alpha = Math.max(0, Math.min(255, Math.round(192 - signedDist * sdfScale)));
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }

  map.addImage(TRAIL_CHEVRON_IMAGE_ID, { width: size, height: size, data }, { sdf: true });
}

export type MapLabelLanguage = 'en' | 'local';

const LANGUAGE_LABEL_LAYER_IDS = [
  'pois-food-labels',
  'pois-retail-labels',
  'water-labels',
  'road-labels-minor',
  'road-labels',
  'pois-parks-labels',
  'pois-health-local',
  'pois-civic-local',
  'pois-landmarks-labels',
  'pois-health-major',
  'places-neighborhoods',
  'places-cities',
] as const;

const CONTEXT_NEIGHBORHOOD_LAYERS = ['places-neighborhoods'] as const;
const CONTEXT_POI_LAYERS = [
  'pois-landmarks-labels',
  'pois-parks-labels',
  'pois-civic-local',
  'pois-health-major',
  'pois-health-local',
  'pois-food-labels',
  'pois-retail-labels',
] as const;
const CONTEXT_ROAD_LAYERS = ['road-labels', 'road-labels-minor'] as const;
const CONTEXT_CITY_LAYERS = ['places-cities'] as const;

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatRelativeTime(isoDate: string): string {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return 'Recently';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function pickFeatureLabel(
  props: Record<string, unknown> | undefined,
  lang: MapLabelLanguage,
): string | null {
  if (!props) return null;
  const local = typeof props.name === 'string' ? props.name.trim() : '';
  const en = typeof props['name:en'] === 'string' ? props['name:en'].trim() : '';
  const chosen = lang === 'local' ? local || en : en || local;
  return chosen || null;
}

function queryNearestLayerLabel(
  map: maplibregl.Map,
  px: number,
  py: number,
  radiusPx: number,
  layerIds: readonly string[],
  lang: MapLabelLanguage,
): string | null {
  const activeLayers = layerIds.filter((id) => Boolean(map.getLayer(id)));
  if (activeLayers.length === 0) return null;
  try {
    const features = map.queryRenderedFeatures(
      [
        [px - radiusPx, py - radiusPx],
        [px + radiusPx, py + radiusPx],
      ],
      { layers: activeLayers },
    );
    for (const f of features) {
      const label = pickFeatureLabel(f.properties as Record<string, unknown> | undefined, lang);
      if (label) return label;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveHumanLocationContext(
  map: maplibregl.Map,
  lon: number,
  lat: number,
  places: GroupPlace[],
  lang: MapLabelLanguage,
  isFuzzed: boolean,
): { prefix: 'At' | 'Located near'; label: string } | null {
  if (!isFuzzed && places.length > 0) {
    let bestInside: { name: string; dist: number } | null = null;
    let bestNearby: { name: string; dist: number } | null = null;
    for (const p of places) {
      const d = distanceMeters(lat, lon, p.latitude, p.longitude);
      if (d <= p.radiusMeters && (!bestInside || d < bestInside.dist)) {
        bestInside = { name: p.name, dist: d };
      } else if (d <= Math.max(p.radiusMeters * 1.8, 350) && (!bestNearby || d < bestNearby.dist)) {
        bestNearby = { name: p.name, dist: d };
      }
    }
    if (bestInside) return { prefix: 'At', label: bestInside.name };
    if (bestNearby) return { prefix: 'Located near', label: bestNearby.name };
  }

  if (!map.isStyleLoaded()) return null;
  const pt = map.project([lon, lat]);
  const canvas = map.getCanvas();
  const w = canvas?.clientWidth || 1000;
  const h = canvas?.clientHeight || 800;
  if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  if (pt.x < -200 || pt.x > w + 200 || pt.y < -200 || pt.y > h + 200) return null;

  const neighborhood =
    queryNearestLayerLabel(map, pt.x, pt.y, 85, CONTEXT_NEIGHBORHOOD_LAYERS, lang) ??
    queryNearestLayerLabel(map, pt.x, pt.y, 180, CONTEXT_NEIGHBORHOOD_LAYERS, lang);

  if (isFuzzed) {
    const city = queryNearestLayerLabel(map, pt.x, pt.y, 240, CONTEXT_CITY_LAYERS, lang);
    const broad = neighborhood ?? city;
    return broad ? { prefix: 'Located near', label: broad } : null;
  }

  const poi = queryNearestLayerLabel(map, pt.x, pt.y, 32, CONTEXT_POI_LAYERS, lang);
  const road = queryNearestLayerLabel(map, pt.x, pt.y, 36, CONTEXT_ROAD_LAYERS, lang);
  const city = queryNearestLayerLabel(map, pt.x, pt.y, 240, CONTEXT_CITY_LAYERS, lang);

  const label = neighborhood ?? poi ?? road ?? city;
  return label ? { prefix: 'Located near', label } : null;
}

const GEO_KIND_MAX_RADIUS_METERS: Record<
  'country' | 'region' | 'locality' | 'neighborhood',
  number
> = {
  country: 600_000,
  region: 220_000,
  locality: 60_000,
  neighborhood: 12_000,
};

function queryClusterGeoCandidates(
  map: maplibregl.Map,
  lon: number,
  lat: number,
  lang: MapLabelLanguage,
  options?: { countryHint?: string | null; includeNonCountry?: boolean },
): { candidates: ClusterGeoCandidate[]; localizedCountryName: string | null } {
  const candidates: ClusterGeoCandidate[] = [];
  if (!map.isStyleLoaded() || !map.getSource('openmaptiles')) {
    return { candidates, localizedCountryName: null };
  }

  let sourceFeatures: ReturnType<maplibregl.Map['querySourceFeatures']>;
  try {
    sourceFeatures = map.querySourceFeatures('openmaptiles', {
      sourceLayer: 'places',
    });
  } catch {
    return { candidates, localizedCountryName: null };
  }

  const byKey = new Map<string, ClusterGeoCandidate>();
  const countryHintLower = options?.countryHint?.trim().toLowerCase() || '';
  const includeNonCountry = options?.includeNonCountry ?? true;
  let localizedCountryName: string | null = null;

  for (const f of sourceFeatures) {
    const props = f.properties as Record<string, unknown> | undefined;
    const kind = normalizeProtomapsPlaceKind(props?.kind);
    if (!kind) continue;

    if (kind === 'country' && countryHintLower && lang === 'local') {
      const enName = typeof props?.['name:en'] === 'string' ? props['name:en'].trim() : '';
      const rawName = typeof props?.name === 'string' ? props.name.trim() : '';
      if (
        (enName && enName.toLowerCase() === countryHintLower) ||
        (rawName && rawName.toLowerCase() === countryHintLower)
      ) {
        localizedCountryName = rawName || enName || localizedCountryName;
      }
    }

    if (!includeNonCountry && kind !== 'country') continue;
    if (kind === 'country' && countryHintLower) continue;

    const geom = f.geometry;
    if (
      !geom ||
      typeof geom !== 'object' ||
      (geom as { type?: string }).type !== 'Point' ||
      !Array.isArray((geom as { coordinates?: unknown }).coordinates)
    ) {
      continue;
    }

    const coords = (geom as { coordinates: unknown[] }).coordinates;
    const fLon = Number(coords[0]);
    const fLat = Number(coords[1]);
    if (!Number.isFinite(fLon) || !Number.isFinite(fLat)) continue;

    const distMeters = haversineMeters(lat, lon, fLat, fLon);
    if (distMeters > GEO_KIND_MAX_RADIUS_METERS[kind]) continue;

    const label = pickFeatureLabel(props, lang);
    if (!label) continue;

    const dedupeKey = `${kind}|${label.toLowerCase()}`;
    const existing = byKey.get(dedupeKey);
    if (!existing || distMeters < existing.distanceMeters) {
      byKey.set(dedupeKey, { kind, label, distanceMeters: distMeters });
    }
  }

  return { candidates: [...byKey.values()], localizedCountryName };
}

function buildPopupDetailsHtml(params: {
  latitude: number;
  longitude: number;
  recordedAt: string;
  extraLines?: string[];
}): string {
  const extras = (params.extraLines ?? [])
    .map((line) => `<div class="text-zinc-500 dark:text-zinc-400">${escapeHtml(line)}</div>`)
    .join('');
  return `
    <details class="mt-1.5 border-t border-zinc-100 pt-1.5 dark:border-zinc-800">
      <summary class="cursor-pointer select-none text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
        Details
      </summary>
      <div class="mt-1 space-y-0.5 text-[11px]">
        ${extras}
        <div class="font-mono text-zinc-500 dark:text-zinc-400">${params.latitude.toFixed(4)}, ${params.longitude.toFixed(4)}</div>
        <div class="text-zinc-400 dark:text-zinc-500">${escapeHtml(new Date(params.recordedAt).toLocaleTimeString())}</div>
      </div>
    </details>
  `;
}

function buildLabelTextExpression(lang: MapLabelLanguage): maplibregl.ExpressionSpecification {
  return lang === 'local'
    ? ['coalesce', ['get', 'name'], ['get', 'name:en']]
    : ['coalesce', ['get', 'name:en'], ['get', 'name']];
}

function applyMapLabelLanguage(map: maplibregl.Map, lang: MapLabelLanguage): void {
  const expr = buildLabelTextExpression(lang);
  for (const layerId of LANGUAGE_LABEL_LAYER_IDS) {
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, 'text-field', expr);
    }
  }
}

function applyMapTheme(map: maplibregl.Map, theme: ResolvedMapTheme): void {
  for (const entry of getMapPaintOverrides(theme)) {
    if (map.getLayer(entry.layerId)) {
      map.setPaintProperty(entry.layerId, entry.property, entry.value);
    }
  }
  applyWorldLandTheme(map, theme);
  applyTerminatorTheme(map, theme);
  applyGlobeSky(map, theme);
}

function applyGlobeSky(map: maplibregl.Map, theme: ResolvedMapTheme): void {
  const skyFn = (map as unknown as { setSky?: (sky: Record<string, unknown>) => void }).setSky;
  if (typeof skyFn !== 'function') return;
  try {
    if (theme === 'dark') {
      skyFn.call(map, {
        'sky-color': '#030712',
        'sky-horizon-blend': 0.45,
        'horizon-color': '#1b3556',
        'horizon-fog-blend': 0.5,
        'fog-color': '#081220',
        'fog-ground-blend': 0.4,
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 5, 0.55, 7, 0],
      });
    } else {
      skyFn.call(map, {
        'sky-color': '#8eb4d6',
        'sky-horizon-blend': 0.5,
        'horizon-color': '#d7e8f5',
        'horizon-fog-blend': 0.45,
        'fog-color': '#dbeaf4',
        'fog-ground-blend': 0.35,
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.72, 5, 0.42, 7, 0],
      });
    }
  } catch {
    // Ignore unsupported sky configurations on older WebGL contexts
  }
}

function ensureWorldLandLayers(map: maplibregl.Map, theme: ResolvedMapTheme): void {
  if (!map.getSource(WORLD_LAND_SOURCE_ID)) {
    map.addSource(WORLD_LAND_SOURCE_ID, {
      type: 'geojson',
      data: WORLD_LAND_GEOJSON as unknown as maplibregl.GeoJSONSourceSpecification['data'],
    });
  }
  const beforeId = map.getLayer('earth')
    ? 'earth'
    : map.getLayer('water')
      ? 'water'
      : undefined;

  if (!map.getLayer(WORLD_LAND_FILL_LAYER_ID)) {
    map.addLayer(
      {
        id: WORLD_LAND_FILL_LAYER_ID,
        type: 'fill',
        source: WORLD_LAND_SOURCE_ID,
        maxzoom: 8,
        paint: {
          'fill-color': theme === 'dark' ? '#161b24' : '#efeee9',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 0, 1, 6, 0.96, 7.5, 0],
        },
      },
      beforeId,
    );
  }
  if (!map.getLayer(WORLD_LAND_BORDER_LAYER_ID)) {
    map.addLayer(
      {
        id: WORLD_LAND_BORDER_LAYER_ID,
        type: 'line',
        source: WORLD_LAND_SOURCE_ID,
        maxzoom: 8,
        paint: {
          'line-color': theme === 'dark' ? '#2c3647' : '#c6cbd4',
          'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 5, 1.0],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 6, 0.7, 7.5, 0],
        },
      },
      beforeId,
    );
  }
}

function applyWorldLandTheme(map: maplibregl.Map, theme: ResolvedMapTheme): void {
  if (map.getLayer(WORLD_LAND_FILL_LAYER_ID)) {
    map.setPaintProperty(
      WORLD_LAND_FILL_LAYER_ID,
      'fill-color',
      theme === 'dark' ? '#161b24' : '#efeee9',
    );
  }
  if (map.getLayer(WORLD_LAND_BORDER_LAYER_ID)) {
    map.setPaintProperty(
      WORLD_LAND_BORDER_LAYER_ID,
      'line-color',
      theme === 'dark' ? '#2c3647' : '#c6cbd4',
    );
  }
}

function resolveTerminatorBeforeLayerId(map: maplibregl.Map): string | undefined {
  const styleLayers = map.getStyle()?.layers;
  if (Array.isArray(styleLayers)) {
    const firstSymbol = styleLayers.find((layer) => layer.type === 'symbol');
    if (firstSymbol?.id) return firstSymbol.id;
  }
  const preferredTargets = [
    FUZZED_ZONES_FILL_LAYER_ID,
    TRAIL_LINE_LAYER_ID,
  ];
  for (const id of preferredTargets) {
    if (map.getLayer(id)) return id;
  }
  return undefined;
}

function applyTerminatorTheme(map: maplibregl.Map, theme: ResolvedMapTheme): void {
  const isDark = theme === 'dark';
  if (map.getLayer(TERMINATOR_NIGHT_LAYER_ID)) {
    map.setPaintProperty(TERMINATOR_NIGHT_LAYER_ID, 'fill-color', isDark ? '#020612' : '#0a162c');
    map.setPaintProperty(TERMINATOR_NIGHT_LAYER_ID, 'fill-opacity', [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      isDark ? 0.44 : 0.34,
      6,
      isDark ? 0.4 : 0.31,
      9,
      isDark ? 0.24 : 0.19,
      12,
      isDark ? 0.13 : 0.1,
    ]);
  }
  if (map.getLayer(TERMINATOR_ASTRO_LAYER_ID)) {
    map.setPaintProperty(TERMINATOR_ASTRO_LAYER_ID, 'fill-color', isDark ? '#0d1736' : '#1e2b54');
    map.setPaintProperty(TERMINATOR_ASTRO_LAYER_ID, 'fill-opacity', [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      isDark ? 0.34 : 0.27,
      6,
      isDark ? 0.3 : 0.24,
      9,
      isDark ? 0.18 : 0.15,
      12,
      isDark ? 0.09 : 0.07,
    ]);
  }
  if (map.getLayer(TERMINATOR_NAUTICAL_LAYER_ID)) {
    map.setPaintProperty(
      TERMINATOR_NAUTICAL_LAYER_ID,
      'fill-color',
      isDark ? '#43306b' : '#5e4082',
    );
    map.setPaintProperty(TERMINATOR_NAUTICAL_LAYER_ID, 'fill-opacity', [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      isDark ? 0.25 : 0.21,
      6,
      isDark ? 0.22 : 0.19,
      9,
      isDark ? 0.14 : 0.12,
      12,
      isDark ? 0.06 : 0.05,
    ]);
  }
  if (map.getLayer(TERMINATOR_CIVIL_LAYER_ID)) {
    map.setPaintProperty(TERMINATOR_CIVIL_LAYER_ID, 'fill-color', isDark ? '#d96b2b' : '#eb7634');
    map.setPaintProperty(TERMINATOR_CIVIL_LAYER_ID, 'fill-opacity', [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      isDark ? 0.2 : 0.18,
      6,
      isDark ? 0.18 : 0.16,
      9,
      isDark ? 0.11 : 0.1,
      12,
      isDark ? 0.05 : 0.04,
    ]);
  }
  if (map.getLayer(TERMINATOR_HORIZON_LAYER_ID)) {
    map.setPaintProperty(TERMINATOR_HORIZON_LAYER_ID, 'line-color', isDark ? '#f59e0b' : '#f97316');
  }
}

function syncTerminatorLayers(
  map: maplibregl.Map,
  enabled: boolean,
  theme: ResolvedMapTheme,
  projection: 'globe' | 'mercator',
): void {
  if (!enabled) {
    for (const id of TERMINATOR_LAYER_IDS) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', 'none');
      }
    }
    return;
  }

  const data = buildSolarTerminatorGeoJson(new Date(), {
    polarCapLat: projection === 'globe' ? 89.999 : 85.0,
  });
  const existing = map.getSource(TERMINATOR_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (existing) {
    existing.setData(data);
  } else {
    map.addSource(TERMINATOR_SOURCE_ID, { type: 'geojson', data });
  }

  const beforeId = resolveTerminatorBeforeLayerId(map);
  const addBand = (id: string, band: string) => {
    if (!map.getLayer(id)) {
      map.addLayer(
        {
          id,
          type: 'fill',
          source: TERMINATOR_SOURCE_ID,
          filter: ['==', ['get', 'band'], band],
          paint: {
            'fill-color': '#0a162c',
            'fill-opacity': 0.2,
            'fill-antialias': false,
            'fill-outline-color': 'rgba(0, 0, 0, 0)',
          },
        },
        beforeId,
      );
    }
  };

  addBand(TERMINATOR_NIGHT_LAYER_ID, 'night');
  addBand(TERMINATOR_ASTRO_LAYER_ID, 'astronomical');
  addBand(TERMINATOR_NAUTICAL_LAYER_ID, 'nautical');
  addBand(TERMINATOR_CIVIL_LAYER_ID, 'civil');

  if (!map.getLayer(TERMINATOR_HORIZON_LAYER_ID)) {
    map.addLayer(
      {
        id: TERMINATOR_HORIZON_LAYER_ID,
        type: 'line',
        source: TERMINATOR_SOURCE_ID,
        filter: ['==', ['get', 'band'], 'horizon'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#f97316',
          'line-width': ['interpolate', ['linear'], ['zoom'], 0, 2.2, 6, 1.7, 11, 1.0],
          'line-blur': ['interpolate', ['linear'], ['zoom'], 0, 3.0, 6, 2.4, 11, 1.5],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.72, 6, 0.56, 9, 0.28, 12, 0.1],
        },
      },
      beforeId,
    );
  }

  for (const id of TERMINATOR_LAYER_IDS) {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, 'visibility', 'visible');
    }
  }
  applyTerminatorTheme(map, theme);
}

function buildExternalMapsPopupRowHtml(
  latitude: number,
  longitude: number,
  label: string,
): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const urls = buildExternalMapsUrls({ latitude, longitude, label, userAgent: ua });
  return `
    <div class="mt-2 flex items-center gap-1.5 border-t border-zinc-100 pt-1.5 dark:border-zinc-800">
      <a
        href="${escapeHtml(urls.primaryUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="lo-popup-maps-primary inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold text-white no-underline hover:bg-zinc-800"
      >
        Open in Maps
      </a>
      <a
        href="${escapeHtml(urls.fallbackUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        title="Open in browser map"
        class="lo-popup-maps-secondary inline-flex items-center justify-center rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-[10px] font-medium text-zinc-700 no-underline hover:bg-zinc-50"
      >
        Web
      </a>
    </div>
  `;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface SelfLocationFix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  recordedAt: string;
}

interface FocusCoordsRequest {
  latitude: number;
  longitude: number;
  zoom?: number;
  nonce: number;
}

interface DraftPlaceCoords {
  latitude: number;
  longitude: number;
  name?: string;
}

export type MapProjectionMode = 'globe' | 'mercator';

interface MapZoomAction {
  delta: 1 | -1;
  nonce: number;
}

interface MapCanvasProps {
  locations: LocationBroadcast[];
  places?: GroupPlace[];
  trails?: LocationBroadcast[];
  matchedTrails?: MatchedUserTrail[];
  trailMode?: TrailDisplayMode;
  colorTrailsByActivity?: boolean;
  filterTrailUserId?: string | null;
  timelapseFrame?: TimelapseFrame | null;
  focusedTrip?: TrailTripSummary | null;
  focusedTripNonce?: number;
  fitTrailsNonce?: number;
  followUserId?: string | null;
  onFollowInterrupted?: () => void;
  regions?: MapRegion[];
  regionsRevision?: number;
  showTrails?: boolean;
  selectedUserId?: string | null;
  selectedPlaceId?: string | null;
  currentUserId?: string | null;
  currentUserAvatarUrl?: string | null;
  currentUserHaloColor?: string | null;
  currentUserFuzzCircleColor?: string | null;
  selfLocation?: SelfLocationFix | null;
  focusCoords?: FocusCoordsRequest | null;
  initialViewport?: SavedMapViewport | null;
  fitAllNonce?: number;
  zoomAction?: MapZoomAction | null;
  resetNorthNonce?: number;
  draftPlace?: DraftPlaceCoords | null;
  pickingPlace?: boolean;
  pickingVideoCoords?: boolean;
  activeGroupId?: string | null;
  locationVideos?: LocationVideoSnippet[];
  activeMomentSnippetId?: string | null;
  onSelectLocationVideo?: (snippet: LocationVideoSnippet) => void;
  labelLanguage?: MapLabelLanguage;
  mapTheme?: ResolvedMapTheme;
  projection?: MapProjectionMode;
  showTerminator?: boolean;
  activityColors?: ActivityColorsMap;
  fallbackTrailColor?: string | null;
  placeColors?: { group: string; private: string };
  onMapSelectCoords?: (latitude: number, longitude: number) => void;
  onProjectionFallback?: (resolved: MapProjectionMode) => void;
  onBearingChange?: (bearingDeg: number) => void;
  onViewportChange?: (viewport: {
    latitude: number;
    longitude: number;
    zoom: number;
    bearing: number;
  }) => void;
  className?: string;
}

export function MapCanvas({
  locations,
  places = [],
  trails = [],
  matchedTrails = [],
  trailMode = 'roads',
  colorTrailsByActivity = true,
  filterTrailUserId = null,
  timelapseFrame = null,
  focusedTrip = null,
  focusedTripNonce = 0,
  fitTrailsNonce = 0,
  followUserId = null,
  onFollowInterrupted,
  regions,
  regionsRevision = 0,
  showTrails = false,
  selectedUserId,
  selectedPlaceId,
  currentUserId = null,
  currentUserAvatarUrl = null,
  currentUserHaloColor = null,
  currentUserFuzzCircleColor = null,
  selfLocation = null,
  focusCoords = null,
  initialViewport = null,
  fitAllNonce = 0,
  zoomAction = null,
  resetNorthNonce = 0,
  draftPlace = null,
  pickingPlace = false,
  pickingVideoCoords = false,
  activeGroupId = null,
  locationVideos = [],
  activeMomentSnippetId = null,
  onSelectLocationVideo,
  labelLanguage = 'en',
  mapTheme = 'light',
  projection = 'globe',
  showTerminator = true,
  activityColors,
  fallbackTrailColor = null,
  placeColors,
  onMapSelectCoords,
  onProjectionFallback,
  onBearingChange,
  onViewportChange,
  className,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const styleReadyRef = useRef(false);
  const lastRegionsSigRef = useRef<string | null>(null);
  const markersRef = useRef<
    Map<
      string,
      {
        marker: maplibregl.Marker;
        signature: string;
        loc: LocationBroadcast;
        haloColor: string;
        avatarUrl: string | null;
      }
    >
  >(new Map());
  const markerAnimFramesRef = useRef<Map<string, number>>(new Map());
  const placeMarkersRef = useRef<
    Map<string, { marker: maplibregl.Marker; place: GroupPlace; color: string }>
  >(new Map());
  const draftPlaceMarkerRef = useRef<maplibregl.Marker | null>(null);
  const videoMarkersRef = useRef<
    Map<
      string,
      {
        marker: maplibregl.Marker;
        signature: string;
        videoEl?: HTMLVideoElement | null;
        snippet: LocationVideoSnippet;
        isActiveMoment: boolean;
      }
    >
  >(new Map());
  const clusterMarkersRef = useRef<
    Map<
      string,
      {
        clusterId: string;
        marker: maplibregl.Marker;
        element: HTMLDivElement;
        signature: string;
        previewSig: string;
        memberKeys: Set<string>;
        totalCount: number;
        lng: number;
        lat: number;
        glideFrame: number | null;
      }
    >
  >(new Map());
  const clusterGhostMarkersRef = useRef<
    Set<{
      marker: maplibregl.Marker;
      frameId: number | null;
      timeoutId: number | null;
    }>
  >(new Set());
  const hasReconciledClustersRef = useRef(false);
  const openClusterRef = useRef<OpenClusterState | null>(null);
  const clusteredKeysRef = useRef<Set<string>>(new Set());
  const clusterPopupRef = useRef<maplibregl.Popup | null>(null);
  const cameraHistoryRef = useRef<CameraBreadcrumb[]>([]);
  const autoRevealKeyRef = useRef<string | null>(null);
  const reconcileRafRef = useRef<number | null>(null);
  const reconcileClustersRef = useRef<() => void>(() => {});
  const openPopoverElRef = useRef<HTMLDivElement | null>(null);
  const closeOpenClusterRef = useRef<() => void>(() => {});
  const openClusterAnchorRef = useRef<{
    clusterId: string;
    lng: number;
    lat: number;
    pillHalfWidth: number;
    width: number;
    height: number;
    side: PopoverPlacementSide | null;
    obstacles: ScreenRect[];
  } | null>(null);
  const openClusterViewSigRef = useRef<string | null>(null);
  const containerSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const [openClusterView, setOpenClusterView] = useState<{
    cluster: MapClusterGroup;
    heading: string;
    anchorPoint: { x: number; y: number };
    pillHalfWidth: number;
    metaMap: Map<string, ClusterItemDisplayMeta>;
  } | null>(null);
  const [cameraHistory, setCameraHistory] = useState<CameraBreadcrumb[]>([]);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const selectedUserIdRef = useRef<string | null | undefined>(selectedUserId);
  selectedUserIdRef.current = selectedUserId;
  const selectedPlaceIdRef = useRef<string | null | undefined>(selectedPlaceId);
  selectedPlaceIdRef.current = selectedPlaceId;
  const prevSelectedUserIdRef = useRef<string | null | undefined>(selectedUserId);
  const prevSelectedPlaceIdRef = useRef<string | null | undefined>(selectedPlaceId);
  const prevActiveMomentSnippetIdRef = useRef<string | null | undefined>(activeMomentSnippetId);
  const onSelectLocationVideoRef = useRef(onSelectLocationVideo);
  onSelectLocationVideoRef.current = onSelectLocationVideo;
  const selfMarkerRef = useRef<maplibregl.Marker | null>(null);
  const timelapseMarkersRef = useRef<
    Map<string, { marker: maplibregl.Marker; badgeEl: HTMLSpanElement; dotEl: HTMLSpanElement; signature: string }>
  >(new Map());
  const trailPopupRef = useRef<maplibregl.Popup | null>(null);
  const onFollowInterruptedRef = useRef(onFollowInterrupted);
  onFollowInterruptedRef.current = onFollowInterrupted;
  const followUserIdRef = useRef(followUserId);
  followUserIdRef.current = followUserId;
  const pickingPlaceRef = useRef(pickingPlace);
  pickingPlaceRef.current = pickingPlace;
  const initialViewportRef = useRef<SavedMapViewport | null>(initialViewport);
  const hasSavedViewportRef = useRef<boolean>(Boolean(initialViewport));
  const hasAutoFramedRef = useRef<boolean>(Boolean(initialViewport));
  const lastFlownSelectedUserIdRef = useRef<string | null>(
    initialViewport?.focusedUserId ?? null,
  );
  const locationsRef = useRef<LocationBroadcast[]>(locations);
  locationsRef.current = locations;
  const labelLanguageRef = useRef<MapLabelLanguage>(labelLanguage);
  labelLanguageRef.current = labelLanguage;
  const mapThemeRef = useRef<ResolvedMapTheme>(mapTheme);
  mapThemeRef.current = mapTheme;
  const projectionRef = useRef<MapProjectionMode>(projection);
  projectionRef.current = projection;
  const resolvedProjectionRef = useRef<MapProjectionMode>(projection);
  const showTerminatorRef = useRef<boolean>(showTerminator);
  showTerminatorRef.current = showTerminator;
  const placesRef = useRef<GroupPlace[]>(places);
  placesRef.current = places;
  const currentUserIdRef = useRef<string | null>(currentUserId);
  currentUserIdRef.current = currentUserId;
  const currentUserAvatarUrlRef = useRef<string | null>(currentUserAvatarUrl);
  currentUserAvatarUrlRef.current = currentUserAvatarUrl;
  const selfLocationRef = useRef<SelfLocationFix | null>(selfLocation);
  selfLocationRef.current = selfLocation;
  const onSelectCoordsRef = useRef(onMapSelectCoords);
  onSelectCoordsRef.current = onMapSelectCoords;
  const onProjectionFallbackRef = useRef(onProjectionFallback);
  onProjectionFallbackRef.current = onProjectionFallback;
  const onBearingChangeRef = useRef(onBearingChange);
  onBearingChangeRef.current = onBearingChange;
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  function applyProjectionSafely(
    map: maplibregl.Map,
    requested: MapProjectionMode,
  ): MapProjectionMode {
    try {
      const setProjectionFn = (
        map as unknown as { setProjection?: (spec: { type: MapProjectionMode }) => void }
      ).setProjection;
      if (typeof setProjectionFn !== 'function') {
        if (requested === 'globe') {
          onProjectionFallbackRef.current?.('mercator');
        }
        resolvedProjectionRef.current = 'mercator';
        return 'mercator';
      }
      setProjectionFn.call(map, { type: requested });
      resolvedProjectionRef.current = requested;
      return requested;
    } catch {
      if (requested === 'globe') {
        onProjectionFallbackRef.current?.('mercator');
      }
      resolvedProjectionRef.current = 'mercator';
      try {
        (
          map as unknown as { setProjection?: (spec: { type: MapProjectionMode }) => void }
        ).setProjection?.({ type: 'mercator' });
      } catch {
        // ignore fallback errors
      }
      return 'mercator';
    }
  }

  function buildMemberPopupHtml(loc: LocationBroadcast): string {
    const resolvedAvatar =
      loc.avatarUrl ??
      (loc.userId === currentUserIdRef.current ? currentUserAvatarUrlRef.current : null) ??
      null;
    const safeAvatar = isSafeAvatarUrl(resolvedAvatar) ? resolvedAvatar : null;
    const safeUser = escapeHtml(loc.username);
    const popupAvatarHtml = safeAvatar
      ? `<img src="${escapeHtml(safeAvatar)}" alt="${safeUser}" class="h-7 w-7 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0" />`
      : '';
    const privacyBadge = loc.isFuzzed ? `${loc.privacyMode} · ~1 km` : loc.privacyMode;
    const ctx = mapRef.current
      ? resolveHumanLocationContext(
          mapRef.current,
          loc.longitude,
          loc.latitude,
          placesRef.current,
          labelLanguageRef.current,
          loc.isFuzzed,
        )
      : null;
    const contextHtml = ctx
      ? `<div class="text-[11px] text-zinc-700 dark:text-zinc-300">${escapeHtml(ctx.prefix)} <span class="font-medium text-zinc-950 dark:text-zinc-100">${escapeHtml(ctx.label)}</span></div>`
      : '';
    const insidePlace =
      !loc.isFuzzed && placesRef.current.length > 0
        ? placesRef.current.reduce<{ name: string; dist: number } | null>((best, p) => {
            const d = distanceMeters(loc.latitude, loc.longitude, p.latitude, p.longitude);
            if (d <= p.radiusMeters && (!best || d < best.dist)) {
              return { name: p.name, dist: d };
            }
            return best;
          }, null)
        : null;
    const presence = resolveMemberPresenceStatus({
      recordedAt: loc.recordedAt,
      lastHeartbeatAt: loc.lastHeartbeatAt,
      trackingState: loc.trackingState,
      isFuzzed: loc.isFuzzed,
      insidePlaceName: insidePlace?.name ?? null,
    });
    const statusDotClass = presence.isOnline ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-500';
    const extraLines =
      loc.batteryLevel !== null && loc.batteryLevel !== undefined
        ? [`Battery ${loc.batteryLevel}%`]
        : [];
    const detailsHtml = buildPopupDetailsHtml({
      latitude: loc.latitude,
      longitude: loc.longitude,
      recordedAt: loc.recordedAt,
      extraLines,
    });
    const mapsRowHtml = buildExternalMapsPopupRowHtml(
      loc.latitude,
      loc.longitude,
      loc.isFuzzed ? `${loc.username} (~1km)` : loc.username,
    );

    return `
      <div class="text-xs space-y-1 min-w-[190px]">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            ${popupAvatarHtml}
            <div class="truncate font-semibold text-zinc-950 dark:text-zinc-50">${safeUser}</div>
          </div>
          <span class="shrink-0 rounded-full ${loc.isFuzzed ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300' : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'} px-2 py-0.5 text-[10px] font-semibold">${escapeHtml(privacyBadge)}</span>
        </div>
        ${contextHtml}
        <div class="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span class="inline-block h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}"></span>
          <span>${escapeHtml(presence.detailText)}</span>
        </div>
        ${mapsRowHtml}
        ${detailsHtml}
      </div>
    `;
  }

  function buildSelfPopupHtml(fix: SelfLocationFix): string {
    const accLabel =
      typeof fix.accuracy === 'number' && Number.isFinite(fix.accuracy)
        ? `Accuracy ±${Math.round(fix.accuracy)} m`
        : 'Live browser GPS';
    const ctx = mapRef.current
      ? resolveHumanLocationContext(
          mapRef.current,
          fix.longitude,
          fix.latitude,
          placesRef.current,
          labelLanguageRef.current,
          false,
        )
      : null;
    const contextHtml = ctx
      ? `<div class="text-[11px] text-zinc-700 dark:text-zinc-300">${escapeHtml(ctx.prefix)} <span class="font-medium text-zinc-950 dark:text-zinc-100">${escapeHtml(ctx.label)}</span></div>`
      : '';
    const detailsHtml = buildPopupDetailsHtml({
      latitude: fix.latitude,
      longitude: fix.longitude,
      recordedAt: fix.recordedAt,
      extraLines: [accLabel],
    });
    const mapsRowHtml = buildExternalMapsPopupRowHtml(fix.latitude, fix.longitude, 'My Location');
    return `
      <div class="text-xs space-y-1 min-w-[185px]">
        <div class="font-semibold text-zinc-950 dark:text-zinc-50">You (Live GPS)</div>
        ${contextHtml}
        <div class="text-[11px] text-zinc-500 dark:text-zinc-400">Updated ${escapeHtml(formatRelativeTime(fix.recordedAt))}</div>
        ${mapsRowHtml}
        ${detailsHtml}
      </div>
    `;
  }

  function isReducedMotionPreferred(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof document !== 'undefined' && document.documentElement?.dataset.loReducedMotion === 'on') {
      return true;
    }
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }

  function glideClusterEntry(
    entry: {
      marker: maplibregl.Marker;
      lng: number;
      lat: number;
      glideFrame: number | null;
    },
    targetLng: number,
    targetLat: number,
    options: { immediate?: boolean; durationMs?: number } = {},
  ): void {
    const targetChanged =
      Math.abs(targetLng - entry.lng) >= 1e-7 || Math.abs(targetLat - entry.lat) >= 1e-7;

    if (options.immediate) {
      if (entry.glideFrame !== null) {
        cancelAnimationFrame(entry.glideFrame);
        entry.glideFrame = null;
      }
      entry.lng = targetLng;
      entry.lat = targetLat;
      entry.marker.setLngLat([targetLng, targetLat]);
      return;
    }

    // Keep an already-running glide heading to the same logical target undisturbed across zoom ticks.
    if (!targetChanged) {
      return;
    }

    if (entry.glideFrame !== null) {
      cancelAnimationFrame(entry.glideFrame);
      entry.glideFrame = null;
    }

    entry.lng = targetLng;
    entry.lat = targetLat;

    const start = entry.marker.getLngLat();
    const dLng = targetLng - start.lng;
    const dLat = targetLat - start.lat;

    if (
      isReducedMotionPreferred() ||
      (Math.abs(dLng) < 1e-7 && Math.abs(dLat) < 1e-7) ||
      Math.abs(dLng) > 2 ||
      Math.abs(dLat) > 2
    ) {
      entry.marker.setLngLat([targetLng, targetLat]);
      return;
    }

    const durationMs = options.durationMs ?? 220;
    const startedAt = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      entry.marker.setLngLat([start.lng + dLng * eased, start.lat + dLat * eased]);
      if (t < 1) {
        entry.glideFrame = requestAnimationFrame(step);
      } else {
        entry.glideFrame = null;
      }
    };

    entry.glideFrame = requestAnimationFrame(step);
  }

  function spawnClusterGhost(
    sourceEl: HTMLElement,
    fromLng: number,
    fromLat: number,
    targetLng: number,
    targetLat: number,
    zIndex = '23',
  ): void {
    const map = mapRef.current;
    if (!map || !hasReconciledClustersRef.current || isReducedMotionPreferred()) return;
    if (clusterGhostMarkersRef.current.size >= 24) return;
    const dLng = targetLng - fromLng;
    const dLat = targetLat - fromLat;
    if (Math.abs(dLng) > 2 || Math.abs(dLat) > 2) return;

    const ghostEl = createClusterGhostElement(sourceEl);
    ghostEl.style.zIndex = zIndex;
    const marker = new maplibregl.Marker({ element: ghostEl, anchor: 'center' })
      .setLngLat([fromLng, fromLat])
      .addTo(map);

    const ghostRecord: {
      marker: maplibregl.Marker;
      frameId: number | null;
      timeoutId: number | null;
    } = { marker, frameId: null, timeoutId: null };
    clusterGhostMarkersRef.current.add(ghostRecord);

    const durationMs = 200;
    const startedAt = performance.now();
    const hasDelta = Math.abs(dLng) >= 1e-7 || Math.abs(dLat) >= 1e-7;

    if (hasDelta) {
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        marker.setLngLat([fromLng + dLng * eased, fromLat + dLat * eased]);
        if (t < 1 && clusterGhostMarkersRef.current.has(ghostRecord)) {
          ghostRecord.frameId = requestAnimationFrame(step);
        } else {
          ghostRecord.frameId = null;
        }
      };
      ghostRecord.frameId = requestAnimationFrame(step);
    }

    ghostRecord.timeoutId = window.setTimeout(() => {
      if (ghostRecord.frameId !== null) {
        cancelAnimationFrame(ghostRecord.frameId);
        ghostRecord.frameId = null;
      }
      marker.remove();
      clusterGhostMarkersRef.current.delete(ghostRecord);
    }, durationMs + 30);
  }

  function glideMarker(key: string, marker: maplibregl.Marker, targetLng: number, targetLat: number) {
    const frames = markerAnimFramesRef.current;
    const prevFrame = frames.get(key);
    if (prevFrame !== undefined) {
      cancelAnimationFrame(prevFrame);
      frames.delete(key);
    }

    if (isReducedMotionPreferred()) {
      marker.setLngLat([targetLng, targetLat]);
      return;
    }

    const start = marker.getLngLat();
    const dLng = targetLng - start.lng;
    const dLat = targetLat - start.lat;

    if (
      (Math.abs(dLng) < 1e-7 && Math.abs(dLat) < 1e-7) ||
      Math.abs(dLng) > 0.5 ||
      Math.abs(dLat) > 0.5
    ) {
      marker.setLngLat([targetLng, targetLat]);
      return;
    }

    const durationMs = 600;
    const startedAt = performance.now();

    const step = (now: number) => {
      const elapsed = now - startedAt;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      marker.setLngLat([start.lng + dLng * eased, start.lat + dLat * eased]);
      if (t < 1) {
        frames.set(key, requestAnimationFrame(step));
      } else {
        frames.delete(key);
      }
    };

    frames.set(key, requestAnimationFrame(step));
  }

  function closeAllMarkerPopups(): void {
    clusterPopupRef.current?.remove();
    clusterPopupRef.current = null;
    for (const entry of markersRef.current.values()) {
      entry.marker.getPopup()?.remove();
    }
    for (const entry of placeMarkersRef.current.values()) {
      entry.marker.getPopup()?.remove();
    }
    selfMarkerRef.current?.getPopup()?.remove();
  }

  function measureUiObstacles(): ScreenRect[] {
    const container = containerRef.current;
    if (!container || typeof document === 'undefined') return [];
    const baseRect = container.getBoundingClientRect();
    const obstacles: ScreenRect[] = [];
    const nodes = document.querySelectorAll<HTMLElement>('[data-lo-ui-obstacle]');
    for (const node of nodes) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        continue;
      }
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      obstacles.push({
        left: r.left - baseRect.left - 8,
        top: r.top - baseRect.top - 8,
        right: r.right - baseRect.left + 8,
        bottom: r.bottom - baseRect.top + 8,
      });
    }
    return obstacles;
  }

  function closeOpenCluster(): void {
    autoRevealKeyRef.current = null;
    if (!openClusterRef.current) return;
    openClusterRef.current = null;
    openClusterAnchorRef.current = null;
    openClusterViewSigRef.current = null;
    setOpenClusterView(null);
    reconcileClustersRef.current();
  }
  closeOpenClusterRef.current = closeOpenCluster;

  const handleDismissBackBreadcrumb = useCallback((): void => {
    if (cameraHistoryRef.current.length === 0) return;
    cameraHistoryRef.current = [];
    setCameraHistory([]);
  }, []);

  function handleBackCamera(): void {
    const map = mapRef.current;
    const prev = cameraHistoryRef.current[cameraHistoryRef.current.length - 1];
    if (!map || !prev) return;
    const nextHistory = cameraHistoryRef.current.slice(0, -1);
    cameraHistoryRef.current = nextHistory;
    setCameraHistory(nextHistory);
    closeOpenCluster();
    clusterPopupRef.current?.remove();
    clusterPopupRef.current = null;
    map.flyTo({
      center: prev.center,
      zoom: prev.zoom,
      bearing: prev.bearing,
      duration: 500,
      essential: true,
    });
  }

  function resolveSmartClusterLabel(
    map: maplibregl.Map,
    cluster: MapClusterGroup,
    zoom: number,
  ): ResolvedClusterLabel {
    const placeItems = cluster.items.filter((i) => i.kind === 'place');
    const hasPlaceInCluster = placeItems.length > 0;
    const singlePlaceLabel = placeItems.length === 1 ? placeItems[0].label : null;
    const nonPlaceItems = cluster.items.filter((i) => i.kind !== 'place');
    const onlyFuzzed =
      !hasPlaceInCluster &&
      nonPlaceItems.length > 0 &&
      nonPlaceItems.every((i) => {
        if (i.kind === 'member') return Boolean(markersRef.current.get(i.id)?.loc.isFuzzed);
        if (i.kind === 'video') return Boolean(videoMarkersRef.current.get(i.id)?.snippet.isFuzzed);
        return false;
      });

    const canUseStreetPlace =
      !onlyFuzzed && hasPlaceInCluster && Boolean(singlePlaceLabel?.trim()) && zoom >= 16;
    if (canUseStreetPlace) {
      return pickZoomAwareClusterLabel({
        zoom,
        fallbackLabel: cluster.summary.primaryLabel,
        hasPlaceInCluster,
        placeLabel: singlePlaceLabel,
        candidates: [],
        onlyFuzzed,
      });
    }

    const lang = labelLanguageRef.current;
    const countryPolygon = findCountryAtCoordinates(
      cluster.anchorLatitude,
      cluster.anchorLongitude,
    );

    let candidates: ClusterGeoCandidate[] = [];
    let resolvedCountryName = countryPolygon;

    const needsSourceQuery = zoom >= 6 || !countryPolygon || lang === 'local';
    if (needsSourceQuery && map.isStyleLoaded()) {
      const result = queryClusterGeoCandidates(
        map,
        cluster.anchorLongitude,
        cluster.anchorLatitude,
        lang,
        {
          countryHint: countryPolygon,
          includeNonCountry: zoom >= 6 || !countryPolygon,
        },
      );
      candidates = result.candidates;
      if (result.localizedCountryName) {
        resolvedCountryName = result.localizedCountryName;
      }
    }

    return pickZoomAwareClusterLabel({
      zoom,
      fallbackLabel: cluster.summary.primaryLabel,
      hasPlaceInCluster,
      placeLabel: singlePlaceLabel,
      countryName: resolvedCountryName,
      candidates,
      onlyFuzzed,
    });
  }

  function handleClusterPillClick(cluster: MapClusterGroup): void {
    const map = mapRef.current;
    if (!map) return;

    clusterPopupRef.current?.remove();
    clusterPopupRef.current = null;

    if (shouldZoomToSpreadCluster(cluster, map.getZoom())) {
      const bounds = computeClusterGeoBounds(cluster.items);
      if (bounds) {
        const center = map.getCenter();
        const zoom = map.getZoom();
        const resolved = resolveSmartClusterLabel(map, cluster, zoom);
        const crumbLabel =
          resolved.isGeographic || resolved.kind === 'place'
            ? resolved.label
            : formatZoomBreadcrumbLabel(zoom);
        const crumb: CameraBreadcrumb = {
          center: [center.lng, center.lat],
          zoom,
          bearing: map.getBearing(),
          label: crumbLabel,
        };
        const nextHistory = [...cameraHistoryRef.current, crumb].slice(-MAX_CAMERA_BREADCRUMBS);
        cameraHistoryRef.current = nextHistory;
        setCameraHistory(nextHistory);
        openClusterRef.current = null;
        setOpenClusterView(null);
        autoRevealKeyRef.current = null;
        const isCompact = (containerRef.current?.clientWidth ?? 1024) < 640;
        map.fitBounds(
          [
            [bounds.minLng, bounds.minLat],
            [bounds.maxLng, bounds.maxLat],
          ],
          {
            padding: isCompact
              ? { top: 96, right: 56, bottom: 132, left: 56 }
              : { top: 96, right: 96, bottom: 120, left: 96 },
            maxZoom: CLUSTER_SPREAD_MAX_ZOOM,
            duration: 520,
          },
        );
        return;
      }
    }

    // Items are co-located or at max spread zoom: toggle persistent grouped Popover / Card Strip
    autoRevealKeyRef.current = null;
    if (openClusterRef.current?.clusterId === cluster.clusterId) {
      openClusterRef.current = null;
      openClusterAnchorRef.current = null;
      openClusterViewSigRef.current = null;
      setOpenClusterView(null);
    } else {
      closeAllMarkerPopups();
      openClusterRef.current = {
        clusterId: cluster.clusterId,
        memberKeys: new Set(cluster.items.map((item) => item.key)),
      };
    }
    reconcileClustersRef.current();
  }

  function handleSelectClusterItem(item: ClusterableMapItem): void {
    const map = mapRef.current;
    closeOpenCluster();
    if (item.kind === 'video') {
      const entry = videoMarkersRef.current.get(item.id);
      if (entry) {
        onSelectLocationVideoRef.current?.(entry.snippet);
      }
      return;
    }

    if (!map) return;
    clusterPopupRef.current?.remove();
    clusterPopupRef.current = null;

    if (item.kind === 'member') {
      const entry = markersRef.current.get(item.id);
      if (!entry) return;
      const isHidden = clusteredKeysRef.current.has(item.key);
      if (isHidden) {
        const popup = new maplibregl.Popup({ offset: 18 })
          .setLngLat([entry.loc.longitude, entry.loc.latitude])
          .setHTML(buildMemberPopupHtml(entry.loc))
          .addTo(map);
        clusterPopupRef.current = popup;
      } else {
        entry.marker.togglePopup();
      }
      return;
    }

    if (item.kind === 'place') {
      const entry = placeMarkersRef.current.get(item.id);
      if (!entry) return;
      const isHidden = clusteredKeysRef.current.has(item.key);
      const radiusLabel = `${Math.round(entry.place.radiusMeters)}m`;
      const escName = entry.place.name
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const placeHtml = `<div style="font-family:var(--font-sans),sans-serif;font-size:12px;color:#09090b;min-width:140px;">
        <strong style="font-weight:600;">${escName}</strong><br/>
        <span style="color:#52525b;">${entry.place.isPrivate ? 'Private place' : 'Group place'} · ${radiusLabel} radius</span>
      </div>`;
      if (isHidden) {
        const popup = new maplibregl.Popup({ offset: 14 })
          .setLngLat([entry.place.longitude, entry.place.latitude])
          .setHTML(placeHtml)
          .addTo(map);
        clusterPopupRef.current = popup;
      } else {
        entry.marker.togglePopup();
      }
    }
  }

  function cancelMarkerGlide(userId: string): void {
    const frameId = markerAnimFramesRef.current.get(userId);
    if (frameId !== undefined) {
      cancelAnimationFrame(frameId);
      markerAnimFramesRef.current.delete(userId);
    }
  }

  const syncOpenPopoverPosition = useCallback((): void => {
    const map = mapRef.current;
    const meta = openClusterAnchorRef.current;
    const el = openPopoverElRef.current;
    const size = containerSizeRef.current;
    if (!map || !meta || size.width <= 0 || size.height <= 0) return;

    const projected = map.project([meta.lng, meta.lat]);
    if (!isPointInViewport({ x: projected.x, y: projected.y }, size, 0)) {
      closeOpenClusterRef.current();
      return;
    }

    if (!el || size.width < 640) return;

    const pos = computeAnchoredPopoverPosition(
      { x: projected.x, y: projected.y },
      size,
      { width: meta.width, height: meta.height },
      {
        pillGapX: Math.max(44, Math.round(meta.pillHalfWidth) + 12),
        pillGapY: 30,
        edgeMargin: 16,
        topSafeMargin: 16,
        bottomSafeMargin: 82,
        preferredSide: meta.side ?? undefined,
        obstacles: meta.obstacles,
        round: false,
      },
    );
    meta.side = pos.side;
    el.style.transform = `translate3d(${pos.left}px, ${pos.top}px, 0)`;
  }, []);

  const handlePopoverLayout = useCallback(
    (size: { width: number; height: number }): void => {
      const meta = openClusterAnchorRef.current;
      if (!meta) return;
      meta.width = size.width;
      meta.height = size.height;
      // Only re-score side on initial open so collapsing a section keeps the popover anchored on the same side.
      if (meta.side === null) {
        meta.obstacles = measureUiObstacles();
      }
      syncOpenPopoverPosition();
    },
    [syncOpenPopoverPosition],
  );

  function reconcileClusters(): void {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container) return;

    const items: ClusterableMapItem[] = [];
    const metaMap = new Map<string, ClusterItemDisplayMeta>();

    for (const entry of placeMarkersRef.current.values()) {
      const { place, color } = entry;
      const projected = map.project([place.longitude, place.latitude]);
      const radiusLabel = `${Math.round(place.radiusMeters)}m`;
      const key = `place:${place.id}`;
      items.push({
        key,
        kind: 'place',
        id: place.id,
        latitude: place.latitude,
        longitude: place.longitude,
        screen: { x: projected.x, y: projected.y },
        label: place.name,
        previewColor: color,
        priority: selectedPlaceIdRef.current === place.id ? 10 : 0,
      });
      metaMap.set(key, {
        subtitle: place.isPrivate ? `Private · ${radiusLabel} geofence` : `${radiusLabel} geofence`,
        badge: radiusLabel,
        accentColor: color,
      });
    }

    for (const entry of markersRef.current.values()) {
      const { loc, haloColor, avatarUrl } = entry;
      const projected = map.project([loc.longitude, loc.latitude]);
      const key = `member:${loc.userId}`;
      const ageLabel = formatRelativeTime(loc.recordedAt);
      const presence = resolveMemberPresenceStatus({
        recordedAt: loc.recordedAt,
        lastHeartbeatAt: loc.lastHeartbeatAt,
        trackingState: loc.trackingState,
      });
      items.push({
        key,
        kind: 'member',
        id: loc.userId,
        latitude: loc.latitude,
        longitude: loc.longitude,
        screen: { x: projected.x, y: projected.y },
        label: loc.username,
        previewColor: haloColor,
        previewAvatarUrl: avatarUrl,
        priority: selectedUserIdRef.current === loc.userId ? 10 : 0,
      });
      metaMap.set(key, {
        subtitle: `${loc.isFuzzed ? 'FUZZED (~1 km)' : 'EXACT'} · ${ageLabel}`,
        badge: presence.isOnline ? 'Live' : ageLabel,
        accentColor: haloColor,
        avatarUrl,
        isFuzzed: loc.isFuzzed,
      });
    }

    for (const entry of videoMarkersRef.current.values()) {
      const { snippet, isActiveMoment } = entry;
      const projected = map.project([snippet.longitude, snippet.latitude]);
      const key = `video:${snippet.id}`;
      const durSec = Math.max(1, Math.round(snippet.durationMs / 1000));
      const friendlyLabel =
        snippet.caption?.trim() ||
        (snippet.isFuzzed ? `${snippet.username} moment` : snippet.placeName || snippet.locationLabel || `${snippet.username} moment`);
      items.push({
        key,
        kind: 'video',
        id: snippet.id,
        latitude: snippet.latitude,
        longitude: snippet.longitude,
        screen: { x: projected.x, y: projected.y },
        label: friendlyLabel,
        priority: isActiveMoment ? 10 : 0,
      });
      metaMap.set(key, {
        subtitle: `by ${snippet.username}${snippet.isFuzzed ? ' · ~1 km zone' : ''}`,
        badge: snippet.isFuzzed ? `~${durSec}s` : `${durSec}s`,
        isFuzzed: snippet.isFuzzed,
      });
    }

    const clusters = computeScreenSpaceClusters(items);
    const plan = resolveOpenCluster(
      clusters,
      openClusterRef.current,
      autoRevealKeyRef.current,
    );

    if (plan.autoRevealHandled && (!map.isMoving() || plan.openCluster)) {
      autoRevealKeyRef.current = null;
    }
    openClusterRef.current = plan.nextOpenState;

    const prevClusteredKeys = clusteredKeysRef.current;
    const nextClusteredKeys = new Set<string>();
    for (const group of clusters) {
      if (group.isCluster) {
        for (const item of group.items) {
          nextClusteredKeys.add(item.key);
        }
      }
    }
    clusteredKeysRef.current = nextClusteredKeys;

    const getMarkerBundle = (item: ClusterableMapItem) => {
      if (item.kind === 'place') {
        const entry = placeMarkersRef.current.get(item.id);
        return entry
          ? { marker: entry.marker, popupBaseOffset: 14, defaultZIndex: '' }
          : null;
      }
      if (item.kind === 'member') {
        const entry = markersRef.current.get(item.id);
        return entry
          ? { marker: entry.marker, popupBaseOffset: 18, defaultZIndex: '' }
          : null;
      }
      const entry = videoMarkersRef.current.get(item.id);
      return entry
        ? {
            marker: entry.marker,
            popupBaseOffset: 0,
            defaultZIndex: entry.isActiveMoment ? '30' : '15',
            videoEl: entry.videoEl,
            isActiveMoment: entry.isActiveMoment,
          }
        : null;
    };

    // 1. Restore standalone markers to their true geographic coordinates and zero offset
    for (const group of plan.singletons) {
      for (const item of group.items) {
        const bundle = getMarkerBundle(item);
        if (!bundle) continue;
        bundle.marker.setLngLat([item.longitude, item.latitude]);
        bundle.marker.setOffset([0, 0]);
        if (bundle.popupBaseOffset > 0) {
          bundle.marker.getPopup()?.setOffset(bundle.popupBaseOffset);
        }
        const el = bundle.marker.getElement();
        el.style.display = '';
        el.style.zIndex = bundle.defaultZIndex;
      }
    }

    // 2. Hide clustered items cleanly and glide newly-absorbed markers into their cluster pill
    for (const group of plan.collapsedClusters) {
      for (const item of group.items) {
        if (item.kind === 'member') {
          cancelMarkerGlide(item.id);
        }
        const bundle = getMarkerBundle(item);
        if (!bundle) continue;
        bundle.marker.getPopup()?.remove();
        if (bundle.videoEl) {
          bundle.videoEl.pause();
        }
        const el = bundle.marker.getElement();
        if (
          hasReconciledClustersRef.current &&
          !prevClusteredKeys.has(item.key) &&
          el.style.display !== 'none'
        ) {
          spawnClusterGhost(
            el,
            item.longitude,
            item.latitude,
            group.anchorLongitude,
            group.anchorLatitude,
            '22',
          );
        }
        el.style.display = 'none';
      }
    }

    // 3. Sync cluster stack pills with in-place reuse, smooth anchor glide, and count bump
    const prevEntries = clusterMarkersRef.current;
    type ClusterMarkerEntry =
      typeof prevEntries extends Map<string, infer V> ? V : never;
    const reusedEntries = new Set<ClusterMarkerEntry>();
    const nextEntries = new Map<string, ClusterMarkerEntry>();
    const openClusterId = plan.openCluster?.clusterId ?? null;
    const currentZoom = map.getZoom();
    let openClusterHeading = plan.openCluster?.summary.primaryLabel ?? '';

    const preparedGroups = plan.collapsedClusters.map((group) => {
      const isOpen = openClusterId === group.clusterId;
      const smartLabel = resolveSmartClusterLabel(map, group, currentZoom);
      if (isOpen) {
        openClusterHeading = smartLabel.heading;
      }
      const previewSig = getClusterPreviewSignature(group);
      const sig = `pill|${group.clusterId}|${isOpen ? '1' : '0'}|${smartLabel.label}|${group.summary.extraCount}|${previewSig}`;
      return { group, isOpen, smartLabel, previewSig, sig };
    });

    // Pass A: keep exact clusterId matches in place first
    const unmatchedPrepared: typeof preparedGroups = [];
    for (const prepared of preparedGroups) {
      const { group, isOpen, smartLabel, previewSig, sig } = prepared;
      const exact = prevEntries.get(group.clusterId);
      if (!exact) {
        unmatchedPrepared.push(prepared);
        continue;
      }
      reusedEntries.add(exact);
      if (exact.signature !== sig) {
        const countChanged = exact.totalCount !== group.summary.totalCount;
        const morphed = updateCollapsedClusterElement(
          exact.element,
          group,
          {
            isOpen,
            displayLabel: smartLabel.label,
            onClick: (target) => {
              handleClusterPillClick(target);
            },
          },
          { bump: countChanged },
        );
        if (morphed) {
          exact.signature = sig;
          exact.previewSig = previewSig;
          exact.totalCount = group.summary.totalCount;
          exact.memberKeys = new Set(group.items.map((item) => item.key));
        }
      }
      glideClusterEntry(exact, group.anchorLongitude, group.anchorLatitude, {
        immediate: isOpen,
      });
      nextEntries.set(group.clusterId, exact);
    }

    // Pass B: reuse unmatched old pills with the largest member overlap so merges glide smoothly
    for (const prepared of unmatchedPrepared) {
      const { group, isOpen, smartLabel, previewSig, sig } = prepared;
      const availablePrev: ClusterMarkerEntry[] = [];
      for (const candidate of prevEntries.values()) {
        if (!reusedEntries.has(candidate)) {
          availablePrev.push(candidate);
        }
      }
      const matched = matchReusableClusterEntry(group, availablePrev);
      if (matched) {
        reusedEntries.add(matched);
        const countChanged = matched.totalCount !== group.summary.totalCount;
        const morphed = updateCollapsedClusterElement(
          matched.element,
          group,
          {
            isOpen,
            displayLabel: smartLabel.label,
            onClick: (target) => {
              handleClusterPillClick(target);
            },
          },
          { bump: countChanged },
        );
        if (morphed) {
          matched.clusterId = group.clusterId;
          matched.signature = sig;
          matched.previewSig = previewSig;
          matched.totalCount = group.summary.totalCount;
          matched.memberKeys = new Set(group.items.map((item) => item.key));
          glideClusterEntry(matched, group.anchorLongitude, group.anchorLatitude, {
            immediate: isOpen,
            durationMs: 220,
          });
          nextEntries.set(group.clusterId, matched);
          continue;
        }
        if (matched.glideFrame !== null) {
          cancelAnimationFrame(matched.glideFrame);
          matched.glideFrame = null;
        }
        matched.marker.remove();
      }

      const overlayEl = createCollapsedClusterElement(group, {
        isOpen,
        displayLabel: smartLabel.label,
        onClick: (target) => {
          handleClusterPillClick(target);
        },
      });
      const marker = new maplibregl.Marker({ element: overlayEl, anchor: 'center' })
        .setLngLat([group.anchorLongitude, group.anchorLatitude])
        .addTo(map);
      nextEntries.set(group.clusterId, {
        clusterId: group.clusterId,
        marker,
        element: overlayEl,
        signature: sig,
        previewSig,
        memberKeys: new Set(group.items.map((item) => item.key)),
        totalCount: group.summary.totalCount,
        lng: group.anchorLongitude,
        lat: group.anchorLatitude,
        glideFrame: null,
      });
    }

    // Pass C: smoothly absorb remaining old pills into the cluster that took over their members
    for (const entry of prevEntries.values()) {
      if (reusedEntries.has(entry)) continue;
      if (entry.glideFrame !== null) {
        cancelAnimationFrame(entry.glideFrame);
        entry.glideFrame = null;
      }
      if (hasReconciledClustersRef.current) {
        const absorber = matchReusableClusterEntry(
          {
            items: Array.from(entry.memberKeys).map((key) => ({ key })),
            summary: { totalCount: entry.totalCount },
          } as Pick<MapClusterGroup, 'items' | 'summary'>,
          Array.from(nextEntries.values()),
        );
        if (absorber) {
          const cur = entry.marker.getLngLat();
          spawnClusterGhost(entry.element, cur.lng, cur.lat, absorber.lng, absorber.lat, '23');
        }
      }
      entry.marker.remove();
    }

    clusterMarkersRef.current = nextEntries;
    hasReconciledClustersRef.current = true;

    // 4. Sync persistent ClusterOverlay anchor point & metadata without re-rendering React on pan frames
    if (plan.openCluster) {
      const projectedAnchor = map.project([
        plan.openCluster.anchorLongitude,
        plan.openCluster.anchorLatitude,
      ]);
      const prevMeta = openClusterAnchorRef.current;
      const sameCluster = prevMeta?.clusterId === plan.openCluster.clusterId;
      const pillEl = clusterMarkersRef.current
        .get(plan.openCluster.clusterId)
        ?.marker.getElement()
        .querySelector<HTMLElement>('[data-lo-cluster-pill]');
      const measuredHalfWidth = pillEl
        ? Math.max(44, Math.round(pillEl.getBoundingClientRect().width / 2))
        : sameCluster
          ? prevMeta.pillHalfWidth
          : 88;
      openClusterAnchorRef.current = {
        clusterId: plan.openCluster.clusterId,
        lng: plan.openCluster.anchorLongitude,
        lat: plan.openCluster.anchorLatitude,
        pillHalfWidth: measuredHalfWidth,
        width: sameCluster ? prevMeta.width : 272,
        height: sameCluster ? prevMeta.height : 220,
        side: sameCluster ? prevMeta.side : null,
        obstacles: sameCluster ? prevMeta.obstacles : measureUiObstacles(),
      };

      const viewSig = `${plan.openCluster.clusterId}|${openClusterHeading}|${plan.openCluster.items
        .map((item) => {
          const m = metaMap.get(item.key);
          return `${item.key}:${item.label}:${m?.subtitle ?? ''}:${m?.badge ?? ''}:${m?.avatarUrl ?? ''}:${m?.accentColor ?? ''}`;
        })
        .join(';')}`;

      if (viewSig !== openClusterViewSigRef.current) {
        openClusterViewSigRef.current = viewSig;
        setOpenClusterView({
          cluster: plan.openCluster,
          heading: openClusterHeading,
          anchorPoint: { x: projectedAnchor.x, y: projectedAnchor.y },
          pillHalfWidth: measuredHalfWidth,
          metaMap,
        });
      } else {
        syncOpenPopoverPosition();
      }
    } else {
      openClusterAnchorRef.current = null;
      openClusterViewSigRef.current = null;
      setOpenClusterView((prev) => (prev ? null : prev));
    }

    // 5. Avoid selfLocation ring peeking underneath a clustered current-user marker
    if (selfMarkerRef.current) {
      const uid = currentUserIdRef.current;
      const hasExactServerMarker = Boolean(
        uid && locationsRef.current.some((l) => l.userId === uid && !l.isFuzzed),
      );
      const hideSelf = Boolean(hasExactServerMarker && uid && nextClusteredKeys.has(`member:${uid}`));
      selfMarkerRef.current.getElement().style.display = hideSelf ? 'none' : '';
    }
  }

  reconcileClustersRef.current = reconcileClusters;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const { tilesBase } = getServiceBaseUrls();
    const resolvedOrigin =
      tilesBase.trim().replace(/\/+$/, '') ||
      (typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin.replace(/\/+$/, '')
        : '');
    const styleUrl = `${resolvedOrigin}/tiles/style.json?v=8`;
    const savedStart = initialViewportRef.current;

    let map: maplibregl.Map;
    try {
      syncCompositeEntries(resolvedOrigin, regions);
      registerCompositePmtilesProtocol(resolvedOrigin);

      map = new maplibregl.Map({
        container: containerRef.current,
        center: savedStart ? savedStart.center : [13.405, 52.52],
        zoom: savedStart ? savedStart.zoom : 13.2,
        bearing: savedStart ? savedStart.bearing : 0,
        attributionControl: false,
        transformRequest: (url) => ({
          url: resolveAbsoluteStyleUrl(url, resolvedOrigin),
        }),
      });
    } catch (err) {
      mapRef.current = null;
      setWebglError(
        err instanceof Error && err.message
          ? err.message
          : 'WebGL map rendering is unavailable in this browser.',
      );
      onProjectionFallbackRef.current?.('mercator');
      return;
    }

    setWebglError(null);

    const emitViewport = () => {
      const center = map.getCenter();
      onViewportChangeRef.current?.({
        latitude: Number(center.lat.toFixed(6)),
        longitude: Number(center.lng.toFixed(6)),
        zoom: map.getZoom(),
        bearing: map.getBearing(),
      });
    };

    const initializeStyledLayers = () => {
      styleReadyRef.current = true;
      ensureWorldLandLayers(map, mapThemeRef.current);
      const effectiveProjection = applyProjectionSafely(map, projectionRef.current);
      applyMapLabelLanguage(map, labelLanguageRef.current);
      applyMapTheme(map, mapThemeRef.current);
      syncTerminatorLayers(
        map,
        showTerminatorRef.current,
        mapThemeRef.current,
        effectiveProjection,
      );
      onBearingChangeRef.current?.(map.getBearing());
      emitViewport();
      reconcileClustersRef.current();
    };

    const scheduleReconcile = () => {
      if (reconcileRafRef.current !== null) return;
      reconcileRafRef.current = requestAnimationFrame(() => {
        reconcileRafRef.current = null;
        reconcileClustersRef.current();
      });
    };

    map.on('load', initializeStyledLayers);
    map.on('rotate', () => {
      onBearingChangeRef.current?.(map.getBearing());
      syncOpenPopoverPosition();
      scheduleReconcile();
    });
    map.on('move', () => {
      if (openClusterRef.current) {
        syncOpenPopoverPosition();
      }
    });
    map.on('zoom', () => {
      if (openClusterRef.current) {
        syncOpenPopoverPosition();
      }
      scheduleReconcile();
    });
    map.on('moveend', () => {
      emitViewport();
      reconcileClustersRef.current();
    });
    map.on('zoomend', () => {
      emitViewport();
      const z = map.getZoom();
      if (cameraHistoryRef.current.length > 0) {
        const next = cameraHistoryRef.current.filter((crumb) => crumb.zoom < z - 0.15);
        if (next.length !== cameraHistoryRef.current.length) {
          cameraHistoryRef.current = next;
          setCameraHistory(next);
        }
      }
      reconcileClustersRef.current();
    });
    map.on('sourcedata', (ev) => {
      if (ev.sourceId === 'openmaptiles' && ev.isSourceLoaded) {
        scheduleReconcile();
      }
    });
    const interruptFollowIfManual = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && followUserIdRef.current) {
        onFollowInterruptedRef.current?.();
      }
    };
    map.on('dragstart', interruptFollowIfManual);
    map.on('wheel', interruptFollowIfManual);
    map.on('touchstart', interruptFollowIfManual);
    const handleBeforeUnload = () => emitViewport();
    const handleWindowKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && openClusterRef.current) {
        closeOpenCluster();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleWindowKeyDown);
    let fallbackStyleApplied = false;
    map.on('error', () => {
      if (fallbackStyleApplied || styleReadyRef.current) return;
      const existingLayers = map.getStyle()?.layers;
      if (Array.isArray(existingLayers) && existingLayers.length > 0) return;
      fallbackStyleApplied = true;
      map.once('style.load', initializeStyledLayers);
      map.setStyle({
        version: 8,
        sources: {},
        layers: [
          {
            id: 'fallback-bg',
            type: 'background',
            paint: {
              'background-color': mapThemeRef.current === 'dark' ? '#0c141d' : '#cfe3ee',
            },
          },
        ],
      });
    });

    map.setStyle(styleUrl, {
      transformStyle: (_prev, nextStyle) => normalizeMapStyleUrls(nextStyle, resolvedOrigin),
    });

    map.on('click', (e) => {
      const targetEl = (e.originalEvent?.target as HTMLElement | null) ?? null;
      const clickedInteractive = Boolean(
        targetEl?.closest(
          '[data-lo-marker], .maplibregl-popup, [data-lo-cluster-popover], [data-lo-cluster-strip], [data-lo-cluster-overflow]',
        ),
      );
      if (!clickedInteractive && openClusterRef.current) {
        closeOpenCluster();
      }
      if (clickedInteractive) return;
      onSelectCoordsRef.current?.(
        Number(e.lngLat.lat.toFixed(6)),
        Number(e.lngLat.lng.toFixed(6)),
      );
    });

    mapRef.current = map;

    const syncContainerSize = () => {
      const el = containerRef.current;
      if (!el) return;
      containerSizeRef.current = { width: el.clientWidth, height: el.clientHeight };
      setContainerSize((prev) =>
        prev.width === el.clientWidth && prev.height === el.clientHeight
          ? prev
          : { width: el.clientWidth, height: el.clientHeight },
      );
      syncOpenPopoverPosition();
    };
    syncContainerSize();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(() => {
            syncContainerSize();
            map.resize();
            scheduleReconcile();
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleWindowKeyDown);
      if (reconcileRafRef.current !== null) {
        cancelAnimationFrame(reconcileRafRef.current);
        reconcileRafRef.current = null;
      }
      emitViewport();
      resizeObserver?.disconnect();
      styleReadyRef.current = false;
      for (const frameId of markerAnimFramesRef.current.values()) {
        cancelAnimationFrame(frameId);
      }
      markerAnimFramesRef.current.clear();
      for (const entry of markersRef.current.values()) {
        entry.marker.remove();
      }
      markersRef.current.clear();
      for (const entry of placeMarkersRef.current.values()) {
        entry.marker.remove();
      }
      placeMarkersRef.current.clear();
      draftPlaceMarkerRef.current?.remove();
      draftPlaceMarkerRef.current = null;
      for (const entry of timelapseMarkersRef.current.values()) {
        entry.marker.remove();
      }
      timelapseMarkersRef.current.clear();
      for (const entry of videoMarkersRef.current.values()) {
        entry.marker.remove();
      }
      videoMarkersRef.current.clear();
      for (const entry of clusterMarkersRef.current.values()) {
        if (entry.glideFrame !== null) {
          cancelAnimationFrame(entry.glideFrame);
          entry.glideFrame = null;
        }
        entry.marker.remove();
      }
      clusterMarkersRef.current.clear();
      for (const ghost of clusterGhostMarkersRef.current) {
        if (ghost.frameId !== null) cancelAnimationFrame(ghost.frameId);
        if (ghost.timeoutId !== null) clearTimeout(ghost.timeoutId);
        ghost.marker.remove();
      }
      clusterGhostMarkersRef.current.clear();
      hasReconciledClustersRef.current = false;
      clusterPopupRef.current?.remove();
      clusterPopupRef.current = null;
      openClusterRef.current = null;
      clusteredKeysRef.current.clear();
      cameraHistoryRef.current = [];
      trailPopupRef.current?.remove();
      trailPopupRef.current = null;
      selfMarkerRef.current?.remove();
      selfMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set<string>();
    const bounds = new maplibregl.LngLatBounds();

    for (const loc of locations) {
      activeIds.add(loc.userId);
      bounds.extend([loc.longitude, loc.latitude]);

      const resolvedAvatar =
        loc.avatarUrl ?? (loc.userId === currentUserId ? currentUserAvatarUrl : null) ?? null;
      const safeAvatar = isSafeAvatarUrl(resolvedAvatar) ? resolvedAvatar : null;
      const rawHalo =
        loc.haloColor ?? (loc.userId === currentUserId ? currentUserHaloColor : null) ?? null;
      const resolvedHaloColor = isSafeHexColor(rawHalo)
        ? rawHalo
        : loc.isFuzzed
          ? DEFAULT_FUZZED_HALO_COLOR
          : DEFAULT_EXACT_HALO_COLOR;
      const hasCustomHalo = isSafeHexColor(rawHalo);
      const signature = `${loc.username}|${safeAvatar ?? ''}|${loc.isFuzzed ? '1' : '0'}|${resolvedHaloColor}`;
      const existing = markersRef.current.get(loc.userId);

      if (existing && existing.signature === signature) {
        existing.loc = loc;
        existing.haloColor = resolvedHaloColor;
        existing.avatarUrl = safeAvatar;
        if (clusteredKeysRef.current.has(`member:${loc.userId}`)) {
          cancelMarkerGlide(loc.userId);
        } else {
          glideMarker(loc.userId, existing.marker, loc.longitude, loc.latitude);
        }
        const popup = existing.marker.getPopup();
        if (popup?.isOpen()) {
          popup.setHTML(buildMemberPopupHtml(loc));
        }
      } else {
        existing?.marker.remove();

        const el = document.createElement('div');
        el.className = 'cursor-pointer select-none';
        el.setAttribute('data-lo-marker', 'member');

        const innerWrap = document.createElement('div');
        innerWrap.className =
          'lo-pin-drop flex flex-col items-center transition-transform duration-200 ease-out hover:scale-110';

        const pill = document.createElement('div');
        pill.className =
          'mb-1.5 rounded-lg border border-zinc-200/90 bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-950 shadow-md backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-50';
        pill.textContent = loc.username;

        const haloShadow = `0 0 0 4px ${hexToRgba(
          resolvedHaloColor,
          hasCustomHalo || loc.isFuzzed ? 0.42 : 0.24,
        )}, 0 10px 18px rgba(9, 9, 11, 0.16)`;

        if (safeAvatar) {
          const avatarWrap = document.createElement('div');
          avatarWrap.className = 'relative h-10 w-10 rounded-full border-2 border-white bg-white';
          avatarWrap.style.boxShadow = haloShadow;

          const clip = document.createElement('div');
          clip.className =
            'flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-xs font-bold text-white';

          const img = document.createElement('img');
          img.src = safeAvatar;
          img.alt = loc.username;
          img.className = 'h-full w-full object-cover';
          img.onerror = () => {
            img.remove();
            clip.textContent = loc.username.slice(0, 1).toUpperCase();
          };
          clip.appendChild(img);

          const statusDot = document.createElement('span');
          statusDot.className = 'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white';
          statusDot.style.backgroundColor = resolvedHaloColor;

          avatarWrap.append(clip, statusDot);
          innerWrap.append(pill, avatarWrap);
        } else {
          const ring = document.createElement('div');
          ring.className = 'flex h-6 w-6 items-center justify-center rounded-full bg-white';
          ring.style.boxShadow = haloShadow;

          const core = document.createElement('div');
          core.className = 'h-3 w-3 rounded-full';
          core.style.backgroundColor = resolvedHaloColor;
          ring.appendChild(core);
          innerWrap.append(pill, ring);
        }

        el.appendChild(innerWrap);

        const popup = new maplibregl.Popup({ offset: 18 }).setHTML(buildMemberPopupHtml(loc));
        popup.on('open', () => {
          closeOpenClusterRef.current();
          const latest = markersRef.current.get(loc.userId)?.loc ?? loc;
          popup.setHTML(buildMemberPopupHtml(latest));
        });

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([loc.longitude, loc.latitude])
          .setPopup(popup)
          .addTo(map);
        markersRef.current.set(loc.userId, {
          marker,
          signature,
          loc,
          haloColor: resolvedHaloColor,
          avatarUrl: safeAvatar,
        });
      }
    }

    for (const [uid, entry] of markersRef.current.entries()) {
      if (!activeIds.has(uid)) {
        const frameId = markerAnimFramesRef.current.get(uid);
        if (frameId !== undefined) {
          cancelAnimationFrame(frameId);
          markerAnimFramesRef.current.delete(uid);
        }
        entry.marker.remove();
        markersRef.current.delete(uid);
      }
    }

    reconcileClustersRef.current();

    if (selectedUserId) {
      if (selectedUserId !== lastFlownSelectedUserIdRef.current) {
        const target = locations.find((l) => l.userId === selectedUserId);
        if (target) {
          lastFlownSelectedUserIdRef.current = selectedUserId;
          hasAutoFramedRef.current = true;
          map.flyTo({
            center: [target.longitude, target.latitude],
            zoom: Math.max(map.getZoom(), 13.5),
            duration: 850,
            curve: 1.35,
            essential: true,
          });
        }
      }
    } else {
      lastFlownSelectedUserIdRef.current = null;
      if (locations.length === 0) {
        if (!hasSavedViewportRef.current) {
          hasAutoFramedRef.current = false;
        }
      } else if (!hasAutoFramedRef.current) {
        hasAutoFramedRef.current = true;
        if (locations.length === 1) {
          map.flyTo({
            center: [locations[0].longitude, locations[0].latitude],
            zoom: 13.5,
            duration: 850,
            curve: 1.35,
            essential: true,
          });
        } else {
          map.fitBounds(bounds, { padding: 110, maxZoom: 14, duration: 800, essential: true });
        }
      }
    }
  }, [locations, selectedUserId, currentUserId, currentUserAvatarUrl, currentUserHaloColor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitAllNonce) return;
    const currentLocations = locationsRef.current;
    hasAutoFramedRef.current = true;
    if (currentLocations.length >= 2) {
      const bounds = new maplibregl.LngLatBounds();
      for (const loc of currentLocations) {
        bounds.extend([loc.longitude, loc.latitude]);
      }
      map.fitBounds(bounds, { padding: 110, maxZoom: 14, duration: 800, essential: true });
    } else if (currentLocations.length === 1) {
      map.flyTo({
        center: [currentLocations[0].longitude, currentLocations[0].latitude],
        zoom: 13.5,
        duration: 850,
        curve: 1.35,
        essential: true,
      });
    } else if (selfLocationRef.current) {
      map.flyTo({
        center: [selfLocationRef.current.longitude, selfLocationRef.current.latitude],
        zoom: 14.5,
        duration: 850,
        curve: 1.35,
        essential: true,
      });
    }
  }, [fitAllNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyFuzzedZonesLayer = () => {
      const features = locations
        .filter((loc) => loc.isFuzzed)
        .map((loc) => {
          const rawFuzzColor =
            loc.fuzzCircleColor ??
            (loc.userId === currentUserId ? currentUserFuzzCircleColor : null) ??
            null;
          const color = isSafeHexColor(rawFuzzColor) ? rawFuzzColor : DEFAULT_FUZZ_CIRCLE_COLOR;
          return {
            type: 'Feature' as const,
            geometry: {
              type: 'Polygon' as const,
              coordinates: [
                buildGeodesicCircleRing(loc.longitude, loc.latitude, FUZZED_AREA_RADIUS_METERS),
              ],
            },
            properties: {
              userId: loc.userId,
              username: loc.username,
              color,
            },
          };
        });

      const geojson = { type: 'FeatureCollection' as const, features };
      const existingSource = map.getSource(FUZZED_ZONES_SOURCE_ID) as
        | maplibregl.GeoJSONSource
        | undefined;
      if (existingSource) {
        existingSource.setData(geojson);
        return;
      }

      map.addSource(FUZZED_ZONES_SOURCE_ID, { type: 'geojson', data: geojson });
      map.addLayer({
        id: FUZZED_ZONES_FILL_LAYER_ID,
        type: 'fill',
        source: FUZZED_ZONES_SOURCE_ID,
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.14,
        },
      });
      map.addLayer({
        id: FUZZED_ZONES_OUTLINE_LAYER_ID,
        type: 'line',
        source: FUZZED_ZONES_SOURCE_ID,
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 1.75,
          'line-dasharray': [3, 2],
          'line-opacity': 0.65,
        },
      });
    };

    if (styleReadyRef.current || map.isStyleLoaded()) {
      applyFuzzedZonesLayer();
    } else {
      map.once('load', applyFuzzedZonesLayer);
    }
  }, [locations, currentUserId, currentUserFuzzCircleColor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selfLocation) {
      selfMarkerRef.current?.remove();
      selfMarkerRef.current = null;
      return;
    }

    const hasExactServerMarker = Boolean(
      currentUserId && locations.some((l) => l.userId === currentUserId && !l.isFuzzed),
    );

    // Rebuild cleanly when label visibility switches so exact server pin and self puck don't double-label
    selfMarkerRef.current?.remove();
    const el = document.createElement('div');
    el.className = 'cursor-pointer select-none z-10';

    const innerWrap = document.createElement('div');
    innerWrap.className =
      'lo-pin-drop flex flex-col items-center transition-transform duration-200 ease-out hover:scale-110';

    if (!hasExactServerMarker) {
      const pill = document.createElement('div');
      pill.className =
        'mb-1.5 rounded-full border border-zinc-900 bg-zinc-900 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-md';
      pill.textContent = 'You';
      innerWrap.appendChild(pill);
    }

    const safeSelfAvatar =
      !hasExactServerMarker && isSafeAvatarUrl(currentUserAvatarUrl) ? currentUserAvatarUrl : null;
    const selfHaloColor = isSafeHexColor(currentUserHaloColor)
      ? currentUserHaloColor
      : DEFAULT_EXACT_HALO_COLOR;
    const pulseWrap = document.createElement('div');
    pulseWrap.className = safeSelfAvatar
      ? 'relative flex h-10 w-10 items-center justify-center'
      : 'relative flex h-7 w-7 items-center justify-center';
    const halo = document.createElement('div');
    halo.className = 'absolute inset-0 animate-ping rounded-full';
    halo.style.backgroundColor = hexToRgba(selfHaloColor, 0.38);

    const selfShadow = `0 0 0 4px ${hexToRgba(selfHaloColor, 0.28)}, 0 10px 18px rgba(9, 9, 11, 0.18)`;

    if (safeSelfAvatar) {
      const puck = document.createElement('div');
      puck.className =
        'relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-zinc-950';
      puck.style.boxShadow = selfShadow;
      const img = document.createElement('img');
      img.src = safeSelfAvatar;
      img.alt = 'You';
      img.className = 'h-full w-full object-cover';
      puck.appendChild(img);
      pulseWrap.append(halo, puck);
    } else {
      const puck = document.createElement('div');
      puck.className =
        'relative flex h-5 w-5 items-center justify-center rounded-full border-2 border-white';
      puck.style.backgroundColor = selfHaloColor;
      puck.style.boxShadow = selfShadow;
      const dot = document.createElement('div');
      dot.className = 'h-2 w-2 rounded-full bg-white';
      puck.appendChild(dot);
      pulseWrap.append(halo, puck);
    }
    innerWrap.appendChild(pulseWrap);
    el.appendChild(innerWrap);

    const selfPopup = new maplibregl.Popup({ offset: 18 }).setHTML(buildSelfPopupHtml(selfLocation));
    selfPopup.on('open', () => {
      closeOpenClusterRef.current();
      if (selfLocationRef.current) {
        selfPopup.setHTML(buildSelfPopupHtml(selfLocationRef.current));
      }
    });

    selfMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([selfLocation.longitude, selfLocation.latitude])
      .setPopup(selfPopup)
      .addTo(map);
    reconcileClustersRef.current();
  }, [selfLocation, currentUserId, currentUserAvatarUrl, currentUserHaloColor, locations]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCoords) return;
    hasAutoFramedRef.current = true;
    map.flyTo({
      center: [focusCoords.longitude, focusCoords.latitude],
      zoom: focusCoords.zoom ?? 15,
      duration: 850,
      curve: 1.35,
      essential: true,
    });
  }, [focusCoords]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activePlaceIds = new Set<string>();
    const groupColor = placeColors?.group ?? '#0d9488';
    const privateColor = placeColors?.private ?? '#4f46e5';

    for (const place of places) {
      activePlaceIds.add(place.id);
      const existing = placeMarkersRef.current.get(place.id);
      const targetColor = place.isPrivate ? privateColor : groupColor;
      const safeName = escapeHtml(place.name);
      const visibilityTag = place.isPrivate ? 'Private' : 'Shared Group';
      const placeMapsHtml = buildExternalMapsPopupRowHtml(
        place.latitude,
        place.longitude,
        place.name,
      );
      const popupHtml = `
        <div class="text-xs space-y-0.5 min-w-[180px]">
          <div class="font-semibold text-zinc-900 dark:text-zinc-50">${safeName}</div>
          <div class="text-zinc-500 dark:text-zinc-400">${visibilityTag} · ${Math.round(place.radiusMeters)} m</div>
          ${placeMapsHtml}
        </div>
      `;
      if (existing) {
        existing.place = place;
        existing.color = targetColor;
        if (!clusteredKeysRef.current.has(`place:${place.id}`)) {
          existing.marker.setLngLat([place.longitude, place.latitude]);
        }
        existing.marker.getPopup()?.setHTML(popupHtml);
        const dotEl = existing.marker.getElement().querySelector<HTMLElement>('[data-lo-place-dot]');
        const innerEl = existing.marker.getElement().querySelector<HTMLElement>('[data-lo-place-inner]');
        const labelEl = existing.marker.getElement().querySelector<HTMLElement>('[data-lo-place-label]');
        if (dotEl) dotEl.style.borderColor = targetColor;
        if (innerEl) innerEl.style.backgroundColor = targetColor;
        if (labelEl) {
          labelEl.style.borderColor = hexToRgba(targetColor, 0.55);
          labelEl.textContent = `${place.name} · ${Math.round(place.radiusMeters)}m${place.isPrivate ? ' (Private)' : ''}`;
        }
      } else {
        const el = document.createElement('div');
        el.className = 'cursor-pointer select-none';
        el.setAttribute('data-lo-marker', 'place');
        const innerWrap = document.createElement('div');
        innerWrap.className =
          'lo-pin-drop flex flex-col items-center transition-transform duration-200 ease-out hover:scale-110';
        const label = document.createElement('div');
        label.setAttribute('data-lo-place-label', '1');
        label.className =
          'rounded-lg border bg-white/95 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-900 shadow-sm backdrop-blur dark:bg-zinc-900/95 dark:text-zinc-100';
        label.style.borderColor = hexToRgba(targetColor, 0.55);
        label.textContent = `${place.name} · ${Math.round(place.radiusMeters)}m${place.isPrivate ? ' (Private)' : ''}`;
        const dot = document.createElement('div');
        dot.setAttribute('data-lo-place-dot', '1');
        dot.className =
          'mt-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-dashed bg-white/85 shadow';
        dot.style.borderColor = targetColor;
        const inner = document.createElement('div');
        inner.setAttribute('data-lo-place-inner', '1');
        inner.className = 'h-1.5 w-1.5 rounded-full';
        inner.style.backgroundColor = targetColor;
        dot.appendChild(inner);
        innerWrap.append(label, dot);
        el.appendChild(innerWrap);

        const placePopup = new maplibregl.Popup({ offset: 14 }).setHTML(popupHtml);
        placePopup.on('open', () => {
          closeOpenClusterRef.current();
        });
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([place.longitude, place.latitude])
          .setPopup(placePopup)
          .addTo(map);
        placeMarkersRef.current.set(place.id, { marker, place, color: targetColor });
      }
    }

    for (const [pid, entry] of placeMarkersRef.current.entries()) {
      if (!activePlaceIds.has(pid)) {
        entry.marker.remove();
        placeMarkersRef.current.delete(pid);
      }
    }

    reconcileClustersRef.current();

    if (selectedPlaceId) {
      const target = places.find((p) => p.id === selectedPlaceId);
      if (target) {
        map.flyTo({
          center: [target.longitude, target.latitude],
          zoom: 14,
          duration: 850,
          curve: 1.35,
          essential: true,
        });
      }
    }
  }, [places, selectedPlaceId, placeColors]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickingPlace || pickingVideoCoords ? 'crosshair' : '';
  }, [pickingPlace, pickingVideoCoords]);

  // Synchronize clickable Location Video Snippet pins (#36, #43)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const groupScopedSnippets = filterGroupLocationVideos(locationVideos, activeGroupId);
    const visibleSnippets =
      showTrails && filterTrailUserId
        ? groupScopedSnippets.filter((v) => v.userId === filterTrailUserId)
        : groupScopedSnippets;

    const activeIds = new Set<string>();
    for (const snippet of visibleSnippets) {
      activeIds.add(snippet.id);
      const isActiveMoment = Boolean(showTrails && activeMomentSnippetId === snippet.id);
      const contextText = snippet.isFuzzed
        ? '~1 km zone'
        : snippet.placeName || snippet.locationLabel || 'Video moment';
      const durSec = Math.max(1, Math.round(snippet.durationMs / 1000));
      const streamGroupId = resolveLocationVideoStreamGroupId(snippet, activeGroupId);
      const streamUrl = streamGroupId
        ? `${getLocationVideoStreamUrl(streamGroupId, snippet.id)}?v=${snippet.byteSize}`
        : null;
      const sig = `${snippet.latitude.toFixed(6)}|${snippet.longitude.toFixed(6)}|${snippet.isFuzzed ? '1' : '0'}|${isActiveMoment ? '1' : '0'}|${contextText}|${snippet.caption ?? ''}|${durSec}|${streamGroupId ?? ''}|${snippet.byteSize}`;
      const existing = videoMarkersRef.current.get(snippet.id);
      if (existing) {
        existing.snippet = snippet;
        existing.isActiveMoment = isActiveMoment;
        if (!clusteredKeysRef.current.has(`video:${snippet.id}`)) {
          existing.marker.setLngLat([snippet.longitude, snippet.latitude]);
        }
        if (existing.signature === sig) continue;
        existing.videoEl?.pause();
        existing.marker.remove();
        videoMarkersRef.current.delete(snippet.id);
      }

      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('data-lo-marker', 'video');
      el.title = `${snippet.username} · ${contextText} (${durSec}s)`;
      el.setAttribute('aria-label', `${snippet.username} video moment (${durSec}s)`);
      el.className = 'lo-video-pin group flex flex-col items-center cursor-pointer select-none focus:outline-none';
      el.style.zIndex = isActiveMoment ? '30' : '15';

      const borderToneClass = isActiveMoment
        ? 'border-emerald-500 ring-4 ring-emerald-400/35'
        : snippet.isFuzzed
          ? 'border-amber-400 dark:border-amber-500/80'
          : 'border-white/95 dark:border-zinc-800';

      const card = document.createElement('div');
      card.className = `lo-video-card flex flex-col items-stretch border-2 bg-white/95 shadow-[0_8px_22px_rgba(9,9,11,0.3)] backdrop-blur-xl transition-all duration-200 ease-out dark:bg-zinc-900/95 ${borderToneClass} ${
        isActiveMoment
          ? 'rounded-xl p-1.5 shadow-[0_14px_34px_rgba(9,9,11,0.36)]'
          : 'rounded-lg p-[2px]'
      }`;

      const thumbWrap = document.createElement('div');
      thumbWrap.className = `lo-video-thumb relative overflow-hidden bg-zinc-900 transition-all duration-200 ease-out ${
        isActiveMoment
          ? 'h-24 w-36 rounded-lg sm:h-28 sm:w-44'
          : 'h-10 w-10 rounded-md'
      }`;

      let videoEl: HTMLVideoElement | null = null;
      if (streamUrl) {
        videoEl = document.createElement('video');
        videoEl.src = `${streamUrl}#t=0.1`;
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.loop = true;
        videoEl.preload = 'metadata';
        videoEl.disablePictureInPicture = true;
        videoEl.className = 'h-full w-full object-cover';
        thumbWrap.appendChild(videoEl);
      }

      const playBadge = document.createElement('div');
      playBadge.className =
        'lo-video-play-scrim pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 transition-opacity duration-200';
      playBadge.innerHTML = `<span class="lo-video-play-icon flex h-5 w-5 items-center justify-center rounded-full bg-zinc-950/70 text-white shadow backdrop-blur-sm transition-transform duration-200"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v14l11-7-11-7z"/></svg></span>`;
      thumbWrap.appendChild(playBadge);
      card.appendChild(thumbWrap);

      const details = document.createElement('div');
      details.className = `lo-video-details overflow-hidden text-left transition-all duration-200 ease-out ${
        isActiveMoment
          ? 'w-36 max-h-20 pt-1.5 opacity-100 sm:w-44'
          : 'w-10 max-h-0 pt-0 opacity-0'
      }`;

      const topRow = document.createElement('div');
      topRow.className = 'flex items-center justify-between gap-1.5';

      const titleEl = document.createElement('div');
      titleEl.className = 'min-w-0 flex-1 truncate text-[10px] font-bold text-zinc-950 dark:text-zinc-50';
      titleEl.textContent = snippet.username;

      const secBadge = document.createElement('span');
      secBadge.className =
        'shrink-0 rounded-full bg-zinc-950 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950';
      secBadge.textContent = snippet.isFuzzed ? `~${durSec}s` : `${durSec}s`;

      topRow.append(titleEl, secBadge);
      details.appendChild(topRow);

      const captionText = snippet.caption?.trim();
      const primaryDetailEl = document.createElement('div');
      primaryDetailEl.className = 'mt-0.5 truncate text-[9px] font-medium text-zinc-600 dark:text-zinc-300';
      primaryDetailEl.textContent = captionText || contextText;
      details.appendChild(primaryDetailEl);

      if (captionText && contextText) {
        const ctxEl = document.createElement('div');
        ctxEl.className = 'truncate text-[8px] text-zinc-400 dark:text-zinc-500';
        ctxEl.textContent = contextText;
        details.appendChild(ctxEl);
      }

      card.appendChild(details);
      el.appendChild(card);

      const tail = document.createElement('div');
      tail.className = `h-2 w-2 -mt-1 rotate-45 border-b-2 border-r-2 bg-white dark:bg-zinc-900 ${
        isActiveMoment
          ? 'border-emerald-500'
          : snippet.isFuzzed
            ? 'border-amber-400 dark:border-amber-500/80'
            : 'border-white/95 dark:border-zinc-800'
      }`;
      el.appendChild(tail);

      const supportsFineHover = () =>
        typeof window === 'undefined' ||
        (window.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches ?? true);

      const handleExpandStart = () => {
        if (!supportsFineHover()) return;
        el.style.zIndex = '50';
        if (videoEl) {
          void videoEl.play().catch(() => {});
        }
      };
      const handleExpandEnd = () => {
        el.style.zIndex = isActiveMoment ? '30' : '15';
        if (videoEl) {
          videoEl.pause();
          try {
            videoEl.currentTime = 0.1;
          } catch {
            // Ignore seek failures before metadata finishes loading
          }
        }
      };

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        handleExpandEnd();
        el.blur();
        onSelectLocationVideoRef.current?.(snippet);
      });
      el.addEventListener('mouseenter', handleExpandStart);
      el.addEventListener('mouseleave', handleExpandEnd);

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([snippet.longitude, snippet.latitude])
        .addTo(map);
      videoMarkersRef.current.set(snippet.id, {
        marker,
        signature: sig,
        videoEl,
        snippet,
        isActiveMoment,
      });
    }

    for (const [vid, entry] of videoMarkersRef.current.entries()) {
      if (!activeIds.has(vid)) {
        entry.videoEl?.pause();
        entry.marker.remove();
        videoMarkersRef.current.delete(vid);
      }
    }

    reconcileClustersRef.current();
  }, [locationVideos, activeGroupId, showTrails, filterTrailUserId, activeMomentSnippetId]);

  useEffect(() => {
    let targetKey: string | null = null;
    if (selectedUserId && selectedUserId !== prevSelectedUserIdRef.current) {
      targetKey = `member:${selectedUserId}`;
    } else if (selectedPlaceId && selectedPlaceId !== prevSelectedPlaceIdRef.current) {
      targetKey = `place:${selectedPlaceId}`;
    } else if (
      showTrails &&
      activeMomentSnippetId &&
      activeMomentSnippetId !== prevActiveMomentSnippetIdRef.current
    ) {
      targetKey = `video:${activeMomentSnippetId}`;
    }
    prevSelectedUserIdRef.current = selectedUserId;
    prevSelectedPlaceIdRef.current = selectedPlaceId;
    prevActiveMomentSnippetIdRef.current = activeMomentSnippetId;

    if (!targetKey) return;
    autoRevealKeyRef.current = targetKey;
    reconcileClustersRef.current();
  }, [selectedUserId, selectedPlaceId, activeMomentSnippetId, showTrails]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const validDraft =
      draftPlace &&
      Number.isFinite(draftPlace.latitude) &&
      Number.isFinite(draftPlace.longitude) &&
      draftPlace.latitude >= -90 &&
      draftPlace.latitude <= 90 &&
      draftPlace.longitude >= -180 &&
      draftPlace.longitude <= 180;

    if (!validDraft || !draftPlace) {
      draftPlaceMarkerRef.current?.remove();
      draftPlaceMarkerRef.current = null;
      return;
    }

    const labelText = draftPlace.name?.trim() || 'Selected place';
    const existing = draftPlaceMarkerRef.current;
    if (existing) {
      existing.setLngLat([draftPlace.longitude, draftPlace.latitude]);
      const pillEl = existing.getElement().querySelector('[data-draft-pill]');
      if (pillEl) {
        pillEl.textContent = labelText;
      }
      return;
    }

    const el = document.createElement('div');
    el.className = 'cursor-grab active:cursor-grabbing select-none z-20';

    const innerWrap = document.createElement('div');
    innerWrap.className = 'lo-pin-drop flex flex-col items-center';

    const pill = document.createElement('div');
    pill.setAttribute('data-draft-pill', 'true');
    pill.className =
      'mb-1 rounded-full border border-zinc-900 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-md';
    pill.textContent = labelText;

    const pinWrap = document.createElement('div');
    pinWrap.className =
      'lo-bob relative flex flex-col items-center transition-transform duration-150 ease-out hover:scale-105';
    pinWrap.innerHTML = `
      <svg width="32" height="38" viewBox="0 0 32 38" fill="none" xmlns="http://www.w3.org/2000/svg" class="drop-shadow-[0_6px_10px_rgba(9,9,11,0.35)]">
        <path d="M16 2C8.82 2 3 7.82 3 15C3 24.4 16 36 16 36C16 36 29 24.4 29 15C29 7.82 23.18 2 16 2Z" fill="#09090b" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>
        <circle cx="16" cy="14.5" r="4.5" fill="#ffffff"/>
      </svg>
      <span class="mt-0.5 h-2 w-2 rounded-full bg-zinc-950/35"></span>
    `;

    innerWrap.append(pill, pinWrap);
    el.appendChild(innerWrap);

    const marker = new maplibregl.Marker({
      element: el,
      anchor: 'bottom',
      draggable: true,
    })
      .setLngLat([draftPlace.longitude, draftPlace.latitude])
      .addTo(map);

    marker.on('dragstart', () => {
      pinWrap.classList.remove('lo-bob');
      pinWrap.classList.add('scale-105');
    });

    marker.on('dragend', () => {
      pinWrap.classList.remove('scale-105');
      pinWrap.classList.add('lo-bob');
      const lngLat = marker.getLngLat();
      onSelectCoordsRef.current?.(
        Number(lngLat.lat.toFixed(6)),
        Number(lngLat.lng.toFixed(6)),
      );
    });

    draftPlaceMarkerRef.current = marker;
  }, [draftPlace]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const getTrailStrokeColor = (
      fallbackColor: string,
    ): string | maplibregl.ExpressionSpecification =>
      colorTrailsByActivity
        ? ([
            'match',
            ['get', 'activityMode'],
            'walking',
            activityColors?.walking ?? TRAIL_ACTIVITY_META.walking.color,
            'running',
            activityColors?.running ?? TRAIL_ACTIVITY_META.running.color,
            'cycling',
            activityColors?.cycling ?? TRAIL_ACTIVITY_META.cycling.color,
            'transit',
            activityColors?.transit ?? TRAIL_ACTIVITY_META.transit.color,
            'driving',
            activityColors?.driving ?? TRAIL_ACTIVITY_META.driving.color,
            'stationary',
            activityColors?.stationary ?? TRAIL_ACTIVITY_META.stationary.color,
            fallbackColor,
          ] as maplibregl.ExpressionSpecification)
        : fallbackColor;

    const applyTrailsLayer = () => {
      const features = !showTrails
        ? []
        : timelapseFrame
          ? timelapseFrame.features
          : focusedTrip && focusedTrip.segments.length > 0
            ? buildTrailGeoJsonFeatures({
                trails: [],
                matchedTrails: [
                  {
                    userId: focusedTrip.userId,
                    username: focusedTrip.username,
                    stops: [],
                    visits: focusedTrip.visits,
                    segments: focusedTrip.segments,
                    hasRoadMatches: focusedTrip.segments.some((s) => s.kind === 'road'),
                  },
                ],
                mode: trailMode,
                places,
              }).features
            : buildTrailGeoJsonFeatures({
                trails,
                matchedTrails,
                mode: trailMode,
                filterUserId: filterTrailUserId,
                places,
              }).features;

      const monoPrimary =
        fallbackTrailColor ?? (mapThemeRef.current === 'dark' ? '#f4f4f5' : '#18181b');
      const roadLineColor = getTrailStrokeColor(monoPrimary);
      const directLineColor = getTrailStrokeColor(monoPrimary);
      const geojson = {
        type: 'FeatureCollection',
        features,
      } as unknown as Parameters<maplibregl.GeoJSONSource['setData']>[0];
      const existingSource = map.getSource(TRAIL_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (existingSource) {
        existingSource.setData(geojson);
        if (map.getLayer(TRAIL_LINE_LAYER_ID)) {
          map.setPaintProperty(TRAIL_LINE_LAYER_ID, 'line-color', roadLineColor);
        }
        if (map.getLayer(TRAIL_DIRECT_LINE_LAYER_ID)) {
          map.setPaintProperty(TRAIL_DIRECT_LINE_LAYER_ID, 'line-color', directLineColor);
        }
        return;
      }
      map.addSource(TRAIL_SOURCE_ID, { type: 'geojson', data: geojson });
      map.addLayer({
        id: TRAIL_FUZZ_ZONE_FILL_ID,
        type: 'fill',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'kind'], 'fuzz-zone']],
        paint: {
          'fill-color': '#f59e0b',
          'fill-opacity': 0.14,
        },
      });
      map.addLayer({
        id: TRAIL_FUZZ_ZONE_LINE_ID,
        type: 'line',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'kind'], 'fuzz-zone']],
        paint: {
          'line-color': '#f59e0b',
          'line-width': 1.5,
          'line-dasharray': [2, 2],
          'line-opacity': 0.75,
        },
      });
      map.addLayer({
        id: TRAIL_LINE_LAYER_ID,
        type: 'line',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'road']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': roadLineColor,
          'line-width': 3.5,
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: TRAIL_DIRECT_LINE_LAYER_ID,
        type: 'line',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'direct']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': directLineColor,
          'line-width': 2.5,
          'line-dasharray': [2, 1.5],
          'line-opacity': 0.75,
        },
      });
      map.addLayer({
        id: TRAIL_SPUR_LINE_LAYER_ID,
        type: 'line',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'kind'], 'spur']],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': mapThemeRef.current === 'dark' ? '#a1a1aa' : '#52525b',
          'line-width': 1.75,
          'line-dasharray': [1.2, 1.5],
          'line-opacity': 0.6,
        },
      });
      ensureTrailChevronImage(map);
      map.addLayer({
        id: TRAIL_CHEVRON_LAYER_ID,
        type: 'symbol',
        source: TRAIL_SOURCE_ID,
        minzoom: 10.5,
        filter: [
          'all',
          ['==', ['geometry-type'], 'LineString'],
          ['in', ['get', 'kind'], ['literal', ['road', 'direct']]],
        ],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 110,
          'icon-image': TRAIL_CHEVRON_IMAGE_ID,
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            0.34,
            14,
            0.46,
            17,
            0.56,
          ],
          'icon-rotate': 90,
          'icon-rotation-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': false,
          'icon-ignore-placement': false,
          'icon-padding': 8,
        },
        paint: {
          'icon-color': mapThemeRef.current === 'dark' ? '#09090b' : '#ffffff',
          'icon-halo-color': mapThemeRef.current === 'dark' ? '#f4f4f5' : '#18181b',
          'icon-halo-width': 0.65,
          'icon-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            0.65,
            12,
            0.9,
          ],
        },
      });
      map.addLayer({
        id: TRAIL_POINT_LAYER_ID,
        type: 'circle',
        source: TRAIL_SOURCE_ID,
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'kind'], 'stop']],
        paint: {
          'circle-radius': [
            'case',
            ['boolean', ['get', 'isDwell'], true],
            [
              'interpolate',
              ['linear'],
              ['zoom'],
              10,
              ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 3.8, 3.2],
              13,
              ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 4.8, 4.0],
              16,
              ['case', ['>', ['coalesce', ['get', 'pingCount'], 1], 1], 5.8, 4.8],
            ],
            ['interpolate', ['linear'], ['zoom'], 14.2, 0, 14.8, 2.5, 16, 3.2],
          ],
          'circle-color': mapThemeRef.current === 'dark' ? '#09090b' : '#ffffff',
          'circle-stroke-color': mapThemeRef.current === 'dark' ? '#f4f4f5' : '#18181b',
          'circle-stroke-width': [
            'case',
            ['boolean', ['get', 'isDwell'], true],
            1.75,
            ['interpolate', ['linear'], ['zoom'], 14.2, 0, 14.8, 1.15],
          ],
          'circle-stroke-opacity': [
            'case',
            ['boolean', ['get', 'isDwell'], true],
            1,
            ['interpolate', ['linear'], ['zoom'], 14.2, 0, 14.8, 0.85],
          ],
          'circle-opacity': [
            'case',
            ['boolean', ['get', 'isDwell'], true],
            1,
            ['interpolate', ['linear'], ['zoom'], 14.2, 0, 14.8, 0.78],
          ],
        },
      });

      map.on('mouseenter', TRAIL_POINT_LAYER_ID, (e) => {
        if (!pickingPlaceRef.current) {
          const feat = e.features?.[0];
          const isDwell =
            feat?.properties?.isDwell === true || feat?.properties?.isDwell === 'true';
          if (map.getZoom() < 14.5 && !isDwell) return;
          map.getCanvas().style.cursor = 'pointer';
        }
      });
      map.on('mouseleave', TRAIL_POINT_LAYER_ID, () => {
        map.getCanvas().style.cursor = pickingPlaceRef.current ? 'crosshair' : '';
      });
      map.on('click', TRAIL_POINT_LAYER_ID, (e) => {
        if (pickingPlaceRef.current) return;
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== 'Point') return;
        const isDwellClick =
          feat.properties?.isDwell === true || feat.properties?.isDwell === 'true';
        if (map.getZoom() < 14.5 && !isDwellClick) return;
        const [lon, lat] = feat.geometry.coordinates as [number, number];
        const props = (feat.properties ?? {}) as Record<string, unknown>;
        const details = resolveTrailPointDetails({
          latitude: lat,
          longitude: lon,
          username: typeof props.username === 'string' ? props.username : undefined,
          firstRecordedAt:
            typeof props.firstRecordedAt === 'string' ? props.firstRecordedAt : undefined,
          lastRecordedAt:
            typeof props.lastRecordedAt === 'string' ? props.lastRecordedAt : undefined,
          pingCount:
            typeof props.pingCount === 'number'
              ? props.pingCount
              : Number(props.pingCount ?? 1) || 1,
          stayDurationMs:
            typeof props.stayDurationMs === 'number'
              ? props.stayDurationMs
              : Number.isFinite(Number(props.stayDurationMs))
                ? Number(props.stayDurationMs)
                : undefined,
          durationLabel:
            typeof props.durationLabel === 'string' ? props.durationLabel : undefined,
          isDwell:
            typeof props.isDwell === 'boolean'
              ? props.isDwell
              : props.isDwell === 'true'
                ? true
                : props.isDwell === 'false'
                  ? false
                  : undefined,
          isFuzzed:
            typeof props.isFuzzed === 'boolean'
              ? props.isFuzzed
              : props.isFuzzed === 'true',
          activityMode:
            typeof props.activityMode === 'string' && props.activityMode in TRAIL_ACTIVITY_META
              ? (props.activityMode as TrailActivityMode)
              : undefined,
          matchedPlaceName:
            typeof props.matchedPlaceName === 'string'
              ? props.matchedPlaceName
              : props.matchedPlaceName === null
                ? null
                : undefined,
          matchedPlaceIsPrivate:
            typeof props.matchedPlaceIsPrivate === 'boolean'
              ? props.matchedPlaceIsPrivate
              : props.matchedPlaceIsPrivate === 'true',
          places: placesRef.current,
        });

        const fmtClock = (iso: string | null) => {
          if (!iso) return 'Unknown time';
          const d = new Date(iso);
          return Number.isNaN(d.getTime())
            ? iso
            : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        };
        const timeRange =
          details.firstRecordedAt &&
          details.lastRecordedAt &&
          details.stayDurationMs >= 60_000
            ? `${fmtClock(details.firstRecordedAt)} – ${fmtClock(details.lastRecordedAt)}`
            : `Recorded ${fmtClock(details.firstRecordedAt)}`;
        const placeLine = details.matchedPlaceName
          ? `<div class="text-[11px] font-medium text-zinc-800 dark:text-zinc-200">At ${escapeHtml(details.matchedPlaceName)}${details.matchedPlaceIsPrivate ? ' (Private)' : ''}</div>`
          : '';
        const activityMeta = details.activityMode ? TRAIL_ACTIVITY_META[details.activityMode] : null;
        const activityHex =
          details.activityMode
            ? activityColors?.[details.activityMode] ?? TRAIL_ACTIVITY_META[details.activityMode].color
            : null;
        const activityBadge = activityMeta && activityHex
          ? `<span class="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"><span style="display:inline-block;width:6px;height:6px;border-radius:9999px;background:${activityHex}"></span>${escapeHtml(activityMeta.label)}</span>`
          : '';
        const stayLine =
          details.stayDurationMs > 0
            ? `Stayed ${escapeHtml(details.durationLabel)}`
            : escapeHtml(details.durationLabel);

        const html = `
          <div class="text-xs space-y-1 min-w-[175px]">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-zinc-950 dark:text-zinc-50">${escapeHtml(details.username)}</span>
              <div class="flex items-center gap-1">
                ${activityBadge}
                <span class="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">${details.isDwell ? 'Stop' : 'Waypoint'}</span>
              </div>
            </div>
            ${placeLine}
            <div class="text-[11px] text-zinc-600 dark:text-zinc-300">${escapeHtml(timeRange)}</div>
            <div class="text-[11px] font-medium text-zinc-900 dark:text-zinc-100">${stayLine}${details.pingCount > 1 ? ` · ${details.pingCount} pings` : ''}</div>
            ${buildExternalMapsPopupRowHtml(lat, lon, details.matchedPlaceName ?? `${details.username} trail`)}
          </div>
        `;

        for (const entry of timelapseMarkersRef.current.values()) {
        entry.marker.remove();
      }
      timelapseMarkersRef.current.clear();
      for (const entry of videoMarkersRef.current.values()) {
        entry.marker.remove();
      }
      videoMarkersRef.current.clear();
      trailPopupRef.current?.remove();
        trailPopupRef.current = new maplibregl.Popup({ offset: 12 })
          .setLngLat([lon, lat])
          .setHTML(html)
          .addTo(map);
      });
    };

    if (styleReadyRef.current || map.isStyleLoaded()) {
      applyTrailsLayer();
    } else {
      map.once('load', applyTrailsLayer);
    }
  }, [
    trails,
    matchedTrails,
    trailMode,
    showTrails,
    colorTrailsByActivity,
    filterTrailUserId,
    focusedTrip,
    timelapseFrame,
    places,
    mapTheme,
    activityColors,
    fallbackTrailColor,
  ]);

  // Synchronize 60 FPS moving Timelapse cursor markers & Follow Camera
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set<string>();
    const frameMarkers = showTrails && timelapseFrame ? timelapseFrame.markers : [];

    for (const m of frameMarkers) {
      activeIds.add(m.userId);
      const actColor =
        m.isFuzzed
          ? '#f59e0b'
          : m.activityMode
            ? activityColors?.[m.activityMode] ?? TRAIL_ACTIVITY_META[m.activityMode].color
            : fallbackTrailColor ?? '#18181b';
      const sig = `${m.username}|${m.isFuzzed ? '1' : '0'}|${actColor}`;
      const existing = timelapseMarkersRef.current.get(m.userId);

      if (existing) {
        existing.marker.setLngLat([m.longitude, m.latitude]);
        if (existing.signature !== sig) {
          existing.signature = sig;
          existing.dotEl.style.backgroundColor = actColor;
          existing.badgeEl.textContent = m.isFuzzed ? `${m.username} · Fuzzed` : m.username;
          existing.badgeEl.style.borderColor = m.isFuzzed ? '#f59e0b' : '';
        }
      } else {
        const el = document.createElement('div');
        el.className = 'pointer-events-none select-none flex flex-col items-center';

        const badgeEl = document.createElement('span');
        badgeEl.className =
          'mb-1 rounded-full border border-zinc-200/90 bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 shadow-md backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-50 whitespace-nowrap';
        badgeEl.textContent = m.isFuzzed ? `${m.username} · Fuzzed` : m.username;
        if (m.isFuzzed) {
          badgeEl.style.borderColor = '#f59e0b';
        }

        const dotEl = document.createElement('span');
        dotEl.className = 'h-4 w-4 rounded-full border-2 border-white shadow-[0_2px_10px_rgba(9,9,11,0.35)]';
        dotEl.style.backgroundColor = actColor;

        el.append(badgeEl, dotEl);
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([m.longitude, m.latitude])
          .addTo(map);
        timelapseMarkersRef.current.set(m.userId, { marker, badgeEl, dotEl, signature: sig });
      }
    }

    for (const [uid, entry] of timelapseMarkersRef.current.entries()) {
      if (!activeIds.has(uid)) {
        entry.marker.remove();
        timelapseMarkersRef.current.delete(uid);
      }
    }

    if (showTrails && followUserId && frameMarkers.length > 0) {
      const target = frameMarkers.find((m) => m.userId === followUserId);
      if (target) {
        map.jumpTo({ center: [target.longitude, target.latitude] });
      }
    }
  }, [timelapseFrame, showTrails, followUserId, activityColors, fallbackTrailColor]);

  // Fit map bounds onto focused Trip when selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !showTrails || !focusedTrip || focusedTripNonce === 0) return;
    const [minLon, minLat, maxLon, maxLat] = focusedTrip.bounds;
    if (
      Math.abs(maxLon - minLon) < 0.0005 &&
      Math.abs(maxLat - minLat) < 0.0005
    ) {
      map.flyTo({ center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2], zoom: 14.5, duration: 550 });
    } else {
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        { padding: 80, maxZoom: 15, duration: 550 },
      );
    }
  }, [focusedTrip, focusedTripNonce, showTrails]);

  // Fit all visible trails when user taps Fit All in Trails mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !showTrails || fitTrailsNonce === 0) return;
    const bounds = new maplibregl.LngLatBounds();
    let count = 0;
    const sourcePoints = filterTrailUserId
      ? trails.filter((t) => t.userId === filterTrailUserId)
      : trails;
    for (const pt of sourcePoints) {
      bounds.extend([pt.longitude, pt.latitude]);
      count += 1;
    }
    if (count === 0) return;
    if (count === 1) {
      map.flyTo({ center: bounds.getCenter(), zoom: 14, duration: 550 });
    } else {
      map.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 550 });
    }
  }, [fitTrailsNonce, showTrails, trails, filterTrailUserId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleReadyRef.current || map.isStyleLoaded()) {
      applyMapLabelLanguage(map, labelLanguage);
    }
    reconcileClustersRef.current();
  }, [labelLanguage]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleReadyRef.current || map.isStyleLoaded()) {
      applyMapTheme(map, mapTheme);
    }
    reconcileClustersRef.current();
  }, [mapTheme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleReadyRef.current || map.isStyleLoaded()) {
      const effectiveProjection = applyProjectionSafely(map, projection);
      applyGlobeSky(map, mapThemeRef.current);
      syncTerminatorLayers(
        map,
        showTerminatorRef.current,
        mapThemeRef.current,
        effectiveProjection,
      );
    }
  }, [projection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const refresh = () => {
      if (styleReadyRef.current || map.isStyleLoaded()) {
        syncTerminatorLayers(
          map,
          showTerminator,
          mapThemeRef.current,
          resolvedProjectionRef.current,
        );
      }
    };
    refresh();
    if (!showTerminator) return;
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [showTerminator]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomAction) return;
    if (zoomAction.delta > 0) {
      map.zoomIn({ duration: 240 });
    } else {
      map.zoomOut({ duration: 240 });
    }
  }, [zoomAction]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !resetNorthNonce) return;
    map.easeTo({ bearing: 0, pitch: 0, duration: 320 });
  }, [resetNorthNonce]);

  useEffect(() => {
    for (const entry of markersRef.current.values()) {
      const popup = entry.marker.getPopup();
      if (popup?.isOpen()) {
        popup.setHTML(buildMemberPopupHtml(entry.loc));
      }
    }
    const selfPopup = selfMarkerRef.current?.getPopup();
    if (selfPopup?.isOpen() && selfLocationRef.current) {
      selfPopup.setHTML(buildSelfPopupHtml(selfLocationRef.current));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, labelLanguage]);

  useEffect(() => {
    const { tilesBase } = getServiceBaseUrls();
    const resolvedOrigin =
      tilesBase.trim().replace(/\/+$/, '') ||
      (typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin.replace(/\/+$/, '')
        : '');
    syncCompositeEntries(resolvedOrigin, regions);
    const map = mapRef.current;
    if (!map || !regions) return;

    const sig = regions
      .filter((r) => !r.isStub)
      .map((r) => `${r.id}:${r.sizeBytes}`)
      .sort()
      .join('|');
    const changed = lastRegionsSigRef.current !== null && lastRegionsSigRef.current !== sig;
    const initialHasSecondary =
      lastRegionsSigRef.current === null &&
      regions.some((r) => !r.isStub && !r.isPrimary);
    lastRegionsSigRef.current = sig;

    if (regionsRevision <= 0 && !changed && !initialHasSecondary) return;

    const refreshSource = () => {
      const source = map.getSource('openmaptiles') as maplibregl.VectorTileSource | undefined;
      if (source && typeof source.setUrl === 'function') {
        const revTag = `${regionsRevision}-${Date.now()}`;
        source.setUrl(`pmtiles://${resolvedOrigin}/tiles/region.pmtiles?rev=${revTag}`);
      }
      reconcileClustersRef.current();
    };

    if (styleReadyRef.current || map.isStyleLoaded()) {
      refreshSource();
    } else {
      map.once('load', refreshSource);
    }
  }, [regions, regionsRevision]);

  const resolvedClassName = `lo-map-canvas isolate z-0 ${
    className ??
    `relative h-full w-full overflow-hidden transition-colors duration-300 ${
      mapTheme === 'dark' ? 'bg-[#0c141d]' : 'bg-[#cfe3ee]'
    }`
  }`;

  return (
    <div className={resolvedClassName}>
      <div ref={containerRef} className="h-full w-full" />
      <ClusterOverlay
        openCluster={openClusterView?.cluster ?? null}
        openClusterHeading={openClusterView?.heading ?? null}
        anchorPoint={openClusterView?.anchorPoint ?? null}
        pillHalfWidth={openClusterView?.pillHalfWidth}
        containerSize={containerSize}
        itemMetaMap={openClusterView?.metaMap ?? new Map()}
        cameraHistory={cameraHistory}
        onBackCamera={handleBackCamera}
        onDismissBackBreadcrumb={handleDismissBackBreadcrumb}
        onSelectItem={handleSelectClusterItem}
        onCloseCluster={closeOpenCluster}
        popoverRef={openPopoverElRef}
        onPopoverLayout={handlePopoverLayout}
      />
      {webglError ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
          <div className="pointer-events-auto max-w-sm rounded-2xl border border-zinc-200/80 bg-white/90 px-5 py-4 text-center shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/90">
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Interactive map unavailable
            </p>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              WebGL could not be initialized in this browser view ({webglError}). Chat, People, Places, and Settings remain available.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
