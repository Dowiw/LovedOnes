export type MapThemePreference = 'system' | 'light' | 'dark';
export type ResolvedMapTheme = 'light' | 'dark';

export const MAP_THEME_STORAGE_KEY = 'lovedones_map_theme_v1';
export const THEME_CHANGE_EVENT = 'lovedones:theme-change';

export function parseMapThemePreference(raw: string | null | undefined): MapThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

export function resolveMapTheme(
  preference: MapThemePreference,
  systemPrefersDark: boolean,
): ResolvedMapTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function readStoredThemePreference(): MapThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    return parseMapThemePreference(window.localStorage.getItem(MAP_THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function applyDocumentTheme(resolved: ResolvedMapTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.dataset.theme = resolved;
  root.dataset.mapTheme = resolved;
  root.style.colorScheme = resolved;
}

export function persistThemePreference(pref: MapThemePreference): ResolvedMapTheme {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MAP_THEME_STORAGE_KEY, pref);
    } catch {
      // ignore storage quota errors
    }
    const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    const resolved = resolveMapTheme(pref, systemDark);
    applyDocumentTheme(resolved);
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { pref, resolved } }));
    return resolved;
  }
  return resolveMapTheme(pref, false);
}

export interface MapLayerPaintOverride {
  layerId: string;
  property: string;
  value: unknown;
}

const LIGHT_MAP_PAINT_OVERRIDES: MapLayerPaintOverride[] = [
  { layerId: 'fallback-bg', property: 'background-color', value: '#e9eff3' },
  { layerId: 'background', property: 'background-color', value: '#cfe3ee' },
  { layerId: 'earth', property: 'fill-color', value: '#f3f2ed' },
  { layerId: 'landuse-urban', property: 'fill-color', value: '#eeede7' },
  { layerId: 'landuse-urban', property: 'fill-opacity', value: 0.65 },
  { layerId: 'landuse-green', property: 'fill-color', value: '#d5e8ce' },
  { layerId: 'landuse-green', property: 'fill-opacity', value: 0.82 },
  { layerId: 'water', property: 'fill-color', value: '#bfe0f0' },
  { layerId: 'water-lines', property: 'line-color', value: '#bfe0f0' },
  { layerId: 'buildings', property: 'fill-color', value: '#e6e4dd' },
  { layerId: 'buildings', property: 'fill-outline-color', value: '#d6d3cb' },
  { layerId: 'roads-rail', property: 'line-color', value: '#94a3b8' },
  { layerId: 'roads-casing', property: 'line-color', value: '#d4d8dd' },
  {
    layerId: 'roads',
    property: 'line-color',
    value: ['match', ['get', 'kind'], 'highway', '#ffffff', 'major_road', '#ffffff', '#fafaf9'],
  },
  { layerId: 'roads-paths', property: 'line-color', value: '#dcdad3' },
  { layerId: 'boundaries', property: 'line-color', value: '#94a3b8' },
  { layerId: 'buildings-housenumbers', property: 'text-color', value: '#9ca3af' },
  { layerId: 'buildings-housenumbers', property: 'text-opacity', value: 0.65 },
  { layerId: 'buildings-housenumbers', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.7)' },
  { layerId: 'pois-food-labels', property: 'icon-opacity', value: 0.5 },
  { layerId: 'pois-food-labels', property: 'text-opacity', value: 0.7 },
  { layerId: 'pois-food-labels', property: 'text-color', value: '#856d5c' },
  { layerId: 'pois-food-labels', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.72)' },
  { layerId: 'pois-retail-labels', property: 'icon-opacity', value: 0.48 },
  { layerId: 'pois-retail-labels', property: 'text-opacity', value: 0.68 },
  { layerId: 'pois-retail-labels', property: 'text-color', value: '#5f7288' },
  { layerId: 'pois-retail-labels', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.72)' },
  { layerId: 'water-labels', property: 'text-opacity', value: 0.75 },
  { layerId: 'water-labels', property: 'text-color', value: '#5c8196' },
  { layerId: 'water-labels', property: 'text-halo-color', value: 'rgba(191, 224, 240, 0.72)' },
  { layerId: 'road-labels-minor', property: 'text-opacity', value: 0.72 },
  { layerId: 'road-labels-minor', property: 'text-color', value: '#6b7280' },
  { layerId: 'road-labels-minor', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.75)' },
  { layerId: 'road-labels', property: 'text-opacity', value: 0.8 },
  { layerId: 'road-labels', property: 'text-color', value: '#525866' },
  { layerId: 'road-labels', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.78)' },
  { layerId: 'pois-parks-labels', property: 'icon-opacity', value: 0.52 },
  { layerId: 'pois-parks-labels', property: 'text-opacity', value: 0.72 },
  { layerId: 'pois-parks-labels', property: 'text-color', value: '#5c735e' },
  { layerId: 'pois-parks-labels', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.72)' },
  { layerId: 'pois-health-local', property: 'icon-opacity', value: 0.5 },
  { layerId: 'pois-health-local', property: 'text-opacity', value: 0.68 },
  { layerId: 'pois-health-local', property: 'text-color', value: '#9c5c64' },
  { layerId: 'pois-health-local', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.72)' },
  { layerId: 'pois-civic-local', property: 'icon-opacity', value: 0.48 },
  { layerId: 'pois-civic-local', property: 'text-opacity', value: 0.68 },
  { layerId: 'pois-civic-local', property: 'text-color', value: '#64748b' },
  { layerId: 'pois-civic-local', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.72)' },
  { layerId: 'pois-landmarks-labels', property: 'icon-opacity', value: 0.56 },
  { layerId: 'pois-landmarks-labels', property: 'text-opacity', value: 0.74 },
  { layerId: 'pois-landmarks-labels', property: 'text-color', value: '#556f8c' },
  { layerId: 'pois-landmarks-labels', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.74)' },
  { layerId: 'pois-health-major', property: 'icon-opacity', value: 0.6 },
  { layerId: 'pois-health-major', property: 'text-opacity', value: 0.76 },
  { layerId: 'pois-health-major', property: 'text-color', value: '#a14b5b' },
  { layerId: 'pois-health-major', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.76)' },
  { layerId: 'places-neighborhoods', property: 'text-opacity', value: 0.78 },
  { layerId: 'places-neighborhoods', property: 'text-color', value: '#5a6575' },
  { layerId: 'places-neighborhoods', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.78)' },
  { layerId: 'places-cities', property: 'text-opacity', value: 0.82 },
  { layerId: 'places-cities', property: 'text-color', value: '#3f4654' },
  { layerId: 'places-cities', property: 'text-halo-color', value: 'rgba(243, 242, 237, 0.82)' },
  { layerId: 'lovedones-trails-line', property: 'line-color', value: '#18181b' },
  { layerId: 'lovedones-trails-direct-line', property: 'line-color', value: '#18181b' },
  { layerId: 'lovedones-trails-spur-line', property: 'line-color', value: '#52525b' },
  { layerId: 'lovedones-trails-chevrons', property: 'icon-color', value: '#ffffff' },
  { layerId: 'lovedones-trails-chevrons', property: 'icon-halo-color', value: '#18181b' },
  { layerId: 'lovedones-trails-pts', property: 'circle-color', value: '#ffffff' },
  { layerId: 'lovedones-trails-pts', property: 'circle-stroke-color', value: '#18181b' },
];

const DARK_MAP_PAINT_OVERRIDES: MapLayerPaintOverride[] = [
  { layerId: 'fallback-bg', property: 'background-color', value: '#111318' },
  { layerId: 'background', property: 'background-color', value: '#0c141d' },
  { layerId: 'earth', property: 'fill-color', value: '#111318' },
  { layerId: 'landuse-urban', property: 'fill-color', value: '#161920' },
  { layerId: 'landuse-urban', property: 'fill-opacity', value: 0.78 },
  { layerId: 'landuse-green', property: 'fill-color', value: '#132019' },
  { layerId: 'landuse-green', property: 'fill-opacity', value: 0.88 },
  { layerId: 'water', property: 'fill-color', value: '#0c1c2c' },
  { layerId: 'water-lines', property: 'line-color', value: '#0c1c2c' },
  { layerId: 'buildings', property: 'fill-color', value: '#1c2028' },
  { layerId: 'buildings', property: 'fill-outline-color', value: '#272c37' },
  { layerId: 'roads-rail', property: 'line-color', value: '#64748b' },
  { layerId: 'roads-casing', property: 'line-color', value: '#1f242e' },
  {
    layerId: 'roads',
    property: 'line-color',
    value: ['match', ['get', 'kind'], 'highway', '#475569', 'major_road', '#384152', '#282e39'],
  },
  { layerId: 'roads-paths', property: 'line-color', value: '#2e3440' },
  { layerId: 'boundaries', property: 'line-color', value: '#475569' },
  { layerId: 'buildings-housenumbers', property: 'text-color', value: '#52525b' },
  { layerId: 'buildings-housenumbers', property: 'text-opacity', value: 0.7 },
  { layerId: 'buildings-housenumbers', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'pois-food-labels', property: 'icon-opacity', value: 0.48 },
  { layerId: 'pois-food-labels', property: 'text-opacity', value: 0.68 },
  { layerId: 'pois-food-labels', property: 'text-color', value: '#b89474' },
  { layerId: 'pois-food-labels', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'pois-retail-labels', property: 'icon-opacity', value: 0.46 },
  { layerId: 'pois-retail-labels', property: 'text-opacity', value: 0.66 },
  { layerId: 'pois-retail-labels', property: 'text-color', value: '#7c96b4' },
  { layerId: 'pois-retail-labels', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'water-labels', property: 'text-opacity', value: 0.72 },
  { layerId: 'water-labels', property: 'text-color', value: '#6b9ab5' },
  { layerId: 'water-labels', property: 'text-halo-color', value: 'rgba(12, 28, 44, 0.72)' },
  { layerId: 'road-labels-minor', property: 'text-opacity', value: 0.7 },
  { layerId: 'road-labels-minor', property: 'text-color', value: '#7c8491' },
  { layerId: 'road-labels-minor', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.76)' },
  { layerId: 'road-labels', property: 'text-opacity', value: 0.78 },
  { layerId: 'road-labels', property: 'text-color', value: '#a1a8b5' },
  { layerId: 'road-labels', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.8)' },
  { layerId: 'pois-parks-labels', property: 'icon-opacity', value: 0.5 },
  { layerId: 'pois-parks-labels', property: 'text-opacity', value: 0.7 },
  { layerId: 'pois-parks-labels', property: 'text-color', value: '#7ca385' },
  { layerId: 'pois-parks-labels', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'pois-health-local', property: 'icon-opacity', value: 0.48 },
  { layerId: 'pois-health-local', property: 'text-opacity', value: 0.68 },
  { layerId: 'pois-health-local', property: 'text-color', value: '#ba7c86' },
  { layerId: 'pois-health-local', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'pois-civic-local', property: 'icon-opacity', value: 0.46 },
  { layerId: 'pois-civic-local', property: 'text-opacity', value: 0.66 },
  { layerId: 'pois-civic-local', property: 'text-color', value: '#8893a3' },
  { layerId: 'pois-civic-local', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.75)' },
  { layerId: 'pois-landmarks-labels', property: 'icon-opacity', value: 0.54 },
  { layerId: 'pois-landmarks-labels', property: 'text-opacity', value: 0.74 },
  { layerId: 'pois-landmarks-labels', property: 'text-color', value: '#829cb8' },
  { layerId: 'pois-landmarks-labels', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.78)' },
  { layerId: 'pois-health-major', property: 'icon-opacity', value: 0.58 },
  { layerId: 'pois-health-major', property: 'text-opacity', value: 0.76 },
  { layerId: 'pois-health-major', property: 'text-color', value: '#c2707e' },
  { layerId: 'pois-health-major', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.8)' },
  { layerId: 'places-neighborhoods', property: 'text-opacity', value: 0.76 },
  { layerId: 'places-neighborhoods', property: 'text-color', value: '#9ca3af' },
  { layerId: 'places-neighborhoods', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.8)' },
  { layerId: 'places-cities', property: 'text-opacity', value: 0.82 },
  { layerId: 'places-cities', property: 'text-color', value: '#cbd5e1' },
  { layerId: 'places-cities', property: 'text-halo-color', value: 'rgba(17, 19, 24, 0.84)' },
  { layerId: 'lovedones-trails-line', property: 'line-color', value: '#f4f4f5' },
  { layerId: 'lovedones-trails-direct-line', property: 'line-color', value: '#f4f4f5' },
  { layerId: 'lovedones-trails-spur-line', property: 'line-color', value: '#a1a1aa' },
  { layerId: 'lovedones-trails-chevrons', property: 'icon-color', value: '#09090b' },
  { layerId: 'lovedones-trails-chevrons', property: 'icon-halo-color', value: '#f4f4f5' },
  { layerId: 'lovedones-trails-pts', property: 'circle-color', value: '#09090b' },
  { layerId: 'lovedones-trails-pts', property: 'circle-stroke-color', value: '#f4f4f5' },
];

export function getMapPaintOverrides(theme: ResolvedMapTheme): readonly MapLayerPaintOverride[] {
  return theme === 'dark' ? DARK_MAP_PAINT_OVERRIDES : LIGHT_MAP_PAINT_OVERRIDES;
}
