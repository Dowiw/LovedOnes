import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BoundingBox, TrailPingLike } from '@loved-ones/shared';
import {
  PmtilesRoadTileProvider,
  RoadEdgeFeature,
  RoadTileProvider,
  RoadTrailMatcher,
} from '../domain/road-trail-matcher.js';

function createMemoryRoadProvider(
  edges: RoadEdgeFeature[],
  rev = 'test-rev-1',
): RoadTileProvider & { calls: number } {
  return {
    calls: 0,
    async getRevisionKey() {
      return rev;
    },
    async getRoadFeaturesForBbox(_bbox: BoundingBox) {
      this.calls += 1;
      return edges;
    },
  };
}

describe('RoadTrailMatcher', () => {
  it('snaps two stops around city blocks along streets and bridges >15m off-road stops with spurs', async () => {
    // 2x2 street grid around 52.5200..52.5240, 13.4000..13.4050 (~445m x 340m)
    const gridEdges: RoadEdgeFeature[] = [
      // South avenue (lat 52.5200)
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.52],
          [13.405, 52.52],
        ],
      },
      // East street (lon 13.4050)
      {
        kind: 'minor_road',
        coords: [
          [13.405, 52.52],
          [13.405, 52.524],
        ],
      },
      // North avenue (lat 52.5240)
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.524],
          [13.405, 52.524],
        ],
      },
      // West street (lon 13.4000)
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.52],
          [13.4, 52.524],
        ],
      },
      // Middle cross street (lat 52.5220)
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.522],
          [13.405, 52.522],
        ],
      },
    ];

    const provider = createMemoryRoadProvider(gridEdges);
    const matcher = new RoadTrailMatcher({ tileProvider: provider });

    // Start inside a building ~30m north of South Ave, end inside a building ~30m west of East St
    const pings: TrailPingLike[] = [
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52028, // ~31m north of 52.5200
        longitude: 13.4005,
        recordedAt: '2026-11-22T10:00:00.000Z',
        speed: 8,
      },
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.5235,
        longitude: 13.40455, // ~30m west of 13.4050
        recordedAt: '2026-11-22T10:03:00.000Z',
        speed: 8,
      },
    ];

    const [matched] = await matcher.matchTrails(pings);
    expect(matched.hasRoadMatches).toBe(true);
    expect(matched.stops).toHaveLength(2);

    const roadSegs = matched.segments.filter((s) => s.kind === 'road');
    const spurSegs = matched.segments.filter((s) => s.kind === 'spur');
    const directSegs = matched.segments.filter((s) => s.kind === 'direct');

    expect(roadSegs).toHaveLength(1);
    expect(directSegs).toHaveLength(0);
    expect(spurSegs).toHaveLength(2);
    // Road path must turn at an intersection (>= 3 vertices), not a 2-point straight diagonal
    expect(roadSegs[0].coordinates.length).toBeGreaterThanOrEqual(3);

    // Second identical query hits result cache without calling provider again
    await matcher.matchTrails(pings);
    expect(provider.calls).toBe(1);
  });

  it('prefers footpaths for walking speeds and roads for driving speeds', async () => {
    // Two parallel links between (13.400, 52.520) and (13.405, 52.520):
    // - A direct park 'path' straight across
    // - A slightly longer 'major_road' detour via 52.5208
    const edges: RoadEdgeFeature[] = [
      {
        kind: 'path',
        coords: [
          [13.4, 52.52],
          [13.405, 52.52],
        ],
      },
      {
        kind: 'major_road',
        coords: [
          [13.4, 52.52],
          [13.4, 52.5208],
          [13.405, 52.5208],
          [13.405, 52.52],
        ],
      },
    ];

    const matcher = new RoadTrailMatcher({ tileProvider: createMemoryRoadProvider(edges) });

    const [walkMatch] = await matcher.matchTrails([
      {
        userId: 'walker',
        username: 'Walk',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-22T10:00:00.000Z',
        speed: 1.3,
      },
      {
        userId: 'walker',
        username: 'Walk',
        latitude: 52.52,
        longitude: 13.405,
        recordedAt: '2026-11-22T10:05:00.000Z',
        speed: 1.4,
      },
    ]);
    expect(walkMatch.segments[0].kind).toBe('road');
    expect(walkMatch.segments[0].roadKind).toBe('path');

    const [driveMatch] = await matcher.matchTrails([
      {
        userId: 'driver',
        username: 'Drive',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-22T10:00:00.000Z',
        speed: 14,
      },
      {
        userId: 'driver',
        username: 'Drive',
        latitude: 52.52,
        longitude: 13.405,
        recordedAt: '2026-11-22T10:00:30.000Z',
        speed: 14,
      },
    ]);
    expect(driveMatch.segments[0].kind).toBe('road');
    expect(driveMatch.segments[0].roadKind).toBe('major_road');
  });

  it('keeps FUZZED trails un-snapped, breaks >30m time gaps, and falls back to direct when off-road', async () => {
    const edges: RoadEdgeFeature[] = [
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.52],
          [13.405, 52.52],
        ],
      },
    ];
    const matcher = new RoadTrailMatcher({ tileProvider: createMemoryRoadProvider(edges) });

    // 1. FUZZED stays direct even when right on top of a road
    const [fuzzed] = await matcher.matchTrails([
      {
        userId: 'fuzzed-user',
        username: 'Fuzzed',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-22T10:00:00.000Z',
        isFuzzed: true,
      },
      {
        userId: 'fuzzed-user',
        username: 'Fuzzed',
        latitude: 52.52,
        longitude: 13.405,
        recordedAt: '2026-11-22T10:02:00.000Z',
        isFuzzed: true,
      },
    ]);
    expect(fuzzed.hasRoadMatches).toBe(false);
    expect(fuzzed.segments).toMatchObject([
      {
        kind: 'direct',
        coordinates: [
          [13.4, 52.52],
          [13.405, 52.52],
        ],
      },
    ]);

    // 2. Time gap > 30 min splits trip cleanly (no fabricated segment across the break)
    const [gapUser] = await matcher.matchTrails([
      {
        userId: 'gap-user',
        username: 'Gap',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-22T08:00:00.000Z',
      },
      {
        userId: 'gap-user',
        username: 'Gap',
        latitude: 52.52,
        longitude: 13.405,
        recordedAt: '2026-11-22T09:00:00.000Z',
      },
    ]);
    expect(gapUser.stops).toHaveLength(2);
    expect(gapUser.segments).toHaveLength(0);

    // 3. Off-road (>150m from any road) falls back to direct dashed segment
    const [offRoad] = await matcher.matchTrails([
      {
        userId: 'off-user',
        username: 'Off',
        latitude: 52.53,
        longitude: 13.4,
        recordedAt: '2026-11-22T10:00:00.000Z',
      },
      {
        userId: 'off-user',
        username: 'Off',
        latitude: 52.53,
        longitude: 13.405,
        recordedAt: '2026-11-22T10:04:00.000Z',
      },
    ]);
    expect(offRoad.hasRoadMatches).toBe(false);
    expect(offRoad.segments).toHaveLength(1);
    expect(offRoad.segments[0].kind).toBe('direct');
  });

  it('ignores placeholder/empty PMTiles archives and falls back cleanly to direct trails', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovedones-pmtiles-empty-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'region.pmtiles'), Buffer.alloc(264, 0));
      const provider = new PmtilesRoadTileProvider({ tilesDir: tmpDir });
      const matcher = new RoadTrailMatcher({ tileProvider: provider });

      const [matched] = await matcher.matchTrails([
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.52,
          longitude: 13.4,
          recordedAt: '2026-11-22T10:00:00.000Z',
        },
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.522,
          longitude: 13.404,
          recordedAt: '2026-11-22T10:05:00.000Z',
        },
      ]);

      expect(matched.hasRoadMatches).toBe(false);
      expect(matched.segments).toMatchObject([
        {
          kind: 'direct',
          coordinates: [
            [13.4, 52.52],
            [13.404, 52.522],
          ],
        },
      ]);
      await matcher.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('snaps tram/transit speeds onto rail lines, skips noisy lateral moving spikes, and only emits spurs for real dwells', async () => {
    const edges: RoadEdgeFeature[] = [
      // Straight tram/rail line along 52.5200
      {
        kind: 'rail',
        coords: [
          [13.4, 52.52],
          [13.408, 52.52],
        ],
      },
      // Parallel side street south of the corridor with perpendicular spur street
      {
        kind: 'minor_road',
        coords: [
          [13.403, 52.52],
          [13.403, 52.5189],
        ],
      },
      {
        kind: 'minor_road',
        coords: [
          [13.4, 52.52],
          [13.408, 52.52],
        ],
      },
    ];

    const matcher = new RoadTrailMatcher({ tileProvider: createMemoryRoadProvider(edges) });
    const [tramMatch] = await matcher.matchTrails([
      {
        userId: 'tram-rider',
        username: 'Tram',
        latitude: 52.52,
        longitude: 13.4005,
        recordedAt: '2026-11-22T14:00:00.000Z',
        speed: 10,
        accuracy: 12,
        heading: 90,
      },
      {
        // Noisy coarse moving Wi-Fi jump ~110m south onto the side street (single 15s ping, not a dwell)
        userId: 'tram-rider',
        username: 'Tram',
        latitude: 52.519,
        longitude: 13.403,
        recordedAt: '2026-11-22T14:00:15.000Z',
        speed: 10,
        accuracy: 95,
      },
      {
        userId: 'tram-rider',
        username: 'Tram',
        latitude: 52.52,
        longitude: 13.406,
        recordedAt: '2026-11-22T14:00:35.000Z',
        speed: 10,
        accuracy: 12,
        heading: 90,
      },
    ]);

    expect(tramMatch.hasRoadMatches).toBe(true);
    // Moving noisy spike must NOT produce a spur or detour south to 52.5190
    expect(tramMatch.segments.filter((s) => s.kind === 'spur')).toHaveLength(0);
    const roadCoords = tramMatch.segments
      .filter((s) => s.kind === 'road')
      .flatMap((s) => s.coordinates);
    expect(roadCoords.length).toBeGreaterThanOrEqual(2);
    expect(roadCoords.every(([, lat]) => Math.abs(lat - 52.52) < 0.0002)).toBe(true);

    // Rail-only track matches at transit speed (> 4.5 m/s)
    const railOnlyMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        {
          kind: 'rail',
          coords: [
            [13.4, 52.52],
            [13.408, 52.52],
          ],
        },
      ]),
    });
    const [railSnap] = await railOnlyMatcher.matchTrails([
      {
        userId: 'tram-only',
        username: 'TramOnly',
        latitude: 52.52005,
        longitude: 13.401,
        recordedAt: '2026-11-22T14:10:00.000Z',
        speed: 11,
      },
      {
        userId: 'tram-only',
        username: 'TramOnly',
        latitude: 52.52005,
        longitude: 13.406,
        recordedAt: '2026-11-22T14:10:30.000Z',
        speed: 11,
      },
    ]);
    expect(railSnap.hasRoadMatches).toBe(true);
    expect(railSnap.segments[0]?.roadKind).toBe('rail');

    // Genuine >90s off-road dwell in a multi-ping trip emits a spur, while moving waypoints do not
    const dwellMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        {
          kind: 'minor_road',
          coords: [
            [13.4, 52.52],
            [13.408, 52.52],
          ],
        },
      ]),
    });
    const [dwellTrip] = await dwellMatcher.matchTrails([
      {
        userId: 'dwell-user',
        username: 'Dwell',
        latitude: 52.5204, // ~44m north of road, genuine 10m dwell
        longitude: 13.401,
        recordedAt: '2026-11-22T15:00:00.000Z',
        accuracy: 10,
      },
      {
        userId: 'dwell-user',
        username: 'Dwell',
        latitude: 52.52042,
        longitude: 13.40102,
        recordedAt: '2026-11-22T15:10:00.000Z',
        accuracy: 10,
      },
      {
        userId: 'dwell-user',
        username: 'Dwell',
        latitude: 52.52002,
        longitude: 13.404,
        recordedAt: '2026-11-22T15:12:00.000Z',
        speed: 8,
        accuracy: 10,
      },
      {
        userId: 'dwell-user',
        username: 'Dwell',
        latitude: 52.52002,
        longitude: 13.407,
        recordedAt: '2026-11-22T15:13:00.000Z',
        speed: 8,
        accuracy: 10,
      },
    ]);
    expect(dwellTrip.segments.filter((s) => s.kind === 'spur')).toHaveLength(1);

    // Off-angle triangle bounce is dropped purely from PMTiles road/rail alignment even when accuracy is reported crisp (15m),
    // while a real 90-degree street corner is preserved.
    const cornerVsSpikeMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // East-west corridor
        { kind: 'major_road', coords: [[13.4, 52.52], [13.408, 52.52]] },
        // Intersecting north-south avenue at 13.408
        { kind: 'major_road', coords: [[13.408, 52.52], [13.408, 52.524]] },
      ]),
    });
    const [angleMatch] = await cornerVsSpikeMatcher.matchTrails([
      {
        userId: 'angle-user',
        username: 'Angle',
        latitude: 52.52,
        longitude: 13.4005,
        recordedAt: '2026-11-22T16:00:00.000Z',
        speed: 10,
        accuracy: 15,
      },
      {
        // Off-angle ~100m north bounce with misreported crisp 15m accuracy
        userId: 'angle-user',
        username: 'Angle',
        latitude: 52.5209,
        longitude: 13.4035,
        recordedAt: '2026-11-22T16:00:20.000Z',
        speed: 10,
        accuracy: 15,
      },
      {
        // Real corner at (52.52, 13.408)
        userId: 'angle-user',
        username: 'Angle',
        latitude: 52.52,
        longitude: 13.408,
        recordedAt: '2026-11-22T16:00:45.000Z',
        speed: 10,
        accuracy: 15,
      },
      {
        // Turning north along intersecting street
        userId: 'angle-user',
        username: 'Angle',
        latitude: 52.5235,
        longitude: 13.408,
        recordedAt: '2026-11-22T16:01:20.000Z',
        speed: 10,
        accuracy: 15,
      },
    ]);
    expect(angleMatch.visits).toHaveLength(3);
    expect(angleMatch.visits?.some((v) => v.latitude > 52.5205 && v.longitude < 13.406)).toBe(false);
    expect(angleMatch.visits?.[2]?.latitude).toBeCloseTo(52.5235, 3);

    // Parallel multi-track rail corridor (tracks 5.5m apart, plus 4 parallel footpaths crowding the station)
    // preserves category diversity and links parallel tracks without falling back to 'direct'.
    const parallelRailMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // 4 closely spaced footpaths right at the station platform (0-2m from stop A)
        { kind: 'path', coords: [[13.4, 52.52000], [13.401, 52.52000]] },
        { kind: 'path', coords: [[13.4, 52.52001], [13.401, 52.52001]] },
        { kind: 'path', coords: [[13.4, 52.52002], [13.401, 52.52002]] },
        { kind: 'path', coords: [[13.4, 52.51999], [13.401, 52.51999]] },
        // Track 1 (west end at station A, ends at tile boundary 13.405)
        { kind: 'rail', coords: [[13.4, 52.52004], [13.405, 52.52004]] },
        // Track 2 (5.5m north of Track 1, continues from 13.405 to station B at 13.410)
        { kind: 'rail', coords: [[13.405, 52.52009], [13.410, 52.52009]] },
      ]),
    });
    const [railCorridorMatch] = await parallelRailMatcher.matchTrails([
      {
        userId: 'rail-user',
        username: 'Rail',
        latitude: 52.52001,
        longitude: 13.4002,
        recordedAt: '2026-11-22T17:00:00.000Z',
        speed: 14,
        accuracy: 12,
      },
      {
        userId: 'rail-user',
        username: 'Rail',
        latitude: 52.52009,
        longitude: 13.4095,
        recordedAt: '2026-11-22T17:00:45.000Z',
        speed: 14,
        accuracy: 12,
      },
    ]);
    expect(railCorridorMatch.hasRoadMatches).toBe(true);
    expect(railCorridorMatch.segments.some((s) => s.kind === 'road' && s.roadKind === 'rail')).toBe(true);

    // T-junction interior linking: side street terminating 0.4m from the interior of a simplified
    // long major_road segment (whose vertices are 300m apart) connects cleanly without a detour loop.
    const tJunctionMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // Simplified north-south arterial road with vertices only at 52.520 and 52.526 (~667m apart)
        { kind: 'major_road', coords: [[13.405, 52.520], [13.405, 52.526]] },
        // Side street approaching from the west and terminating at (13.404995, 52.523) (~0.34m from interior)
        { kind: 'minor_road', coords: [[13.400, 52.523], [13.404995, 52.523]] },
      ]),
    });
    const [tJunctionMatch] = await tJunctionMatcher.matchTrails([
      {
        userId: 'tj-user',
        username: 'Junction',
        latitude: 52.523,
        longitude: 13.4005,
        recordedAt: '2026-11-22T18:00:00.000Z',
        speed: 7,
        accuracy: 10,
      },
      {
        userId: 'tj-user',
        username: 'Junction',
        latitude: 52.5255,
        longitude: 13.405,
        recordedAt: '2026-11-22T18:01:30.000Z',
        speed: 7,
        accuracy: 10,
      },
    ]);
    expect(tJunctionMatch.hasRoadMatches).toBe(true);
    expect(tJunctionMatch.segments.filter((s) => s.kind === 'direct')).toHaveLength(0);
    expect(tJunctionMatch.segments[0].coordinates.length).toBeGreaterThanOrEqual(3);

    // Destination station transfer (rail -> minor_road at currVisit) and rail continuity during stop delays:
    const destTransferMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // Curved rail line from (13.400, 52.520) -> (13.403, 52.522) -> (13.406, 52.520)
        {
          kind: 'rail',
          coords: [
            [13.400, 52.520],
            [13.403, 52.522],
            [13.406, 52.520],
          ],
        },
        // Disconnected local street at destination stop (20m south of rail terminus)
        {
          kind: 'minor_road',
          coords: [
            [13.406, 52.51982],
            [13.408, 52.51982],
          ],
        },
      ]),
    });
    const [destTransferMatch] = await destTransferMatcher.matchTrails([
      {
        userId: 'tram-user',
        username: 'Transit',
        latitude: 52.520,
        longitude: 13.4001,
        recordedAt: '2026-11-22T19:00:00.000Z',
        accuracy: 10,
      },
      {
        // Stop right by the local street 20m off the rail terminus after a 150s stop-to-stop interval (~3.2 m/s average)
        userId: 'tram-user',
        username: 'Transit',
        latitude: 52.51983,
        longitude: 13.40605,
        recordedAt: '2026-11-22T19:02:30.000Z',
        accuracy: 10,
      },
    ]);
    expect(destTransferMatch.hasRoadMatches).toBe(true);
    expect(destTransferMatch.segments.filter((s) => s.kind === 'direct')).toHaveLength(0);
    expect(destTransferMatch.segments[0].roadKind).toBe('rail');

    // Transport-mode inertia: when already moving along a tram/rail line, an intermediate moving
    // ping that drifts slightly closer to an adjacent minor_road stays on the rail corridor
    // instead of hopping onto the road for one point and back onto the tram.
    const modeInertiaMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // Tram track along lat 52.5200
        {
          kind: 'rail',
          coords: [
            [13.400, 52.5200],
            [13.405, 52.5200],
            [13.410, 52.5200],
          ],
        },
        // Parallel minor_road 16m north (lat 52.52014) that touches at the ends
        {
          kind: 'minor_road',
          coords: [
            [13.400, 52.5200],
            [13.400, 52.52014],
            [13.405, 52.52014],
            [13.410, 52.52014],
            [13.410, 52.5200],
          ],
        },
      ]),
    });
    const [inertiaMatch] = await modeInertiaMatcher.matchTrails([
      {
        userId: 'inertia-user',
        username: 'TramRider',
        latitude: 52.5200,
        longitude: 13.4002,
        recordedAt: '2026-11-22T20:00:00.000Z',
        speed: 8,
        accuracy: 15,
      },
      {
        // Intermediate moving ping drifted 12m north toward minor_road (4m from minor_road, 12m from rail)
        userId: 'inertia-user',
        username: 'TramRider',
        latitude: 52.52011,
        longitude: 13.4050,
        recordedAt: '2026-11-22T20:00:45.000Z',
        speed: 8,
        accuracy: 15,
      },
      {
        userId: 'inertia-user',
        username: 'TramRider',
        latitude: 52.5200,
        longitude: 13.4098,
        recordedAt: '2026-11-22T20:01:30.000Z',
        speed: 8,
        accuracy: 15,
      },
    ]);
    expect(inertiaMatch.hasRoadMatches).toBe(true);
    expect(inertiaMatch.segments).toHaveLength(1);
    expect(inertiaMatch.segments[0].roadKind).toBe('rail');
    // Middle visit should snap to the rail line (52.5200) rather than hopping to minor_road (52.52014)
    expect(inertiaMatch.visits?.[1]?.latitude).toBeCloseTo(52.5200, 4);
  });

  it('splits multi-modal trips by activityMode and uses activity weights for route snapping', async () => {
    // 1) Parallel path vs highway: activity='walking' chooses path even if equidistant from highway
    const walkPrefMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        {
          kind: 'highway',
          coords: [
            [13.400, 52.5200],
            [13.405, 52.5200],
          ],
        },
        {
          kind: 'path',
          coords: [
            [13.400, 52.5202],
            [13.405, 52.5202],
          ],
        },
      ]),
    });
    const [walkMatch] = await walkPrefMatcher.matchTrails([
      {
        userId: 'walk-user',
        username: 'Walker',
        latitude: 52.5201,
        longitude: 13.4002,
        recordedAt: '2026-11-24T10:00:00.000Z',
        activity: 'walking',
        accuracy: 15,
      },
      {
        userId: 'walk-user',
        username: 'Walker',
        latitude: 52.5201,
        longitude: 13.4048,
        recordedAt: '2026-11-24T10:03:00.000Z',
        activity: 'walking',
        accuracy: 15,
      },
    ]);
    expect(walkMatch.hasRoadMatches).toBe(true);
    expect(walkMatch.segments[0].roadKind).toBe('path');
    expect(walkMatch.segments[0].activityMode).toBe('walking');

    // 2) Connected multi-modal route: footpath -> rail transit -> major_road driving
    //    must split cleanly into 3 color-codable TrailPathSegments.
    const multiModalMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        {
          kind: 'path',
          coords: [
            [13.400, 52.5200],
            [13.403, 52.5200],
          ],
        },
        {
          kind: 'rail',
          coords: [
            [13.403, 52.5200],
            [13.410, 52.5200],
          ],
        },
        {
          kind: 'major_road',
          coords: [
            [13.410, 52.5200],
            [13.418, 52.5200],
          ],
        },
      ]),
    });
    const [multiModal] = await multiModalMatcher.matchTrails([
      {
        userId: 'mm-user',
        username: 'Commuter',
        latitude: 52.5200,
        longitude: 13.4001,
        recordedAt: '2026-11-24T08:00:00.000Z',
        activity: 'walking',
        speed: 1.4,
        accuracy: 10,
      },
      {
        userId: 'mm-user',
        username: 'Commuter',
        latitude: 52.5200,
        longitude: 13.4030,
        recordedAt: '2026-11-24T08:02:30.000Z',
        activity: 'walking',
        speed: 1.4,
        accuracy: 10,
      },
      {
        userId: 'mm-user',
        username: 'Commuter',
        latitude: 52.5200,
        longitude: 13.4099,
        recordedAt: '2026-11-24T08:03:20.000Z',
        // Null activity tests Android kinematic / rail transit resolution
        activity: null,
        speed: 11,
        accuracy: 10,
      },
      {
        userId: 'mm-user',
        username: 'Commuter',
        latitude: 52.5200,
        longitude: 13.4179,
        recordedAt: '2026-11-24T08:04:00.000Z',
        activity: 'automotive',
        speed: 14,
        accuracy: 10,
      },
    ]);
    expect(multiModal.segments.map((s) => [s.roadKind, s.activityMode])).toEqual([
      ['path', 'walking'],
      ['rail', 'transit'],
      ['major_road', 'driving'],
    ]);
    expect(multiModal.segments).toHaveLength(3);
    for (const seg of multiModal.segments) {
      expect(seg.startedAt).toBeTruthy();
      expect(seg.endedAt).toBeTruthy();
      expect(seg.vertexTimesMs).toHaveLength(seg.coordinates.length);
      expect(seg.vertexTimesMs![0]).toBeLessThanOrEqual(seg.vertexTimesMs![seg.vertexTimesMs!.length - 1]);
    }
  });

  it('keeps S-Bahn/rail rides snapped to rail and classified as transit even with automotive motion hint and parallel streets (#60)', async () => {
    const sbahnMatcher = new RoadTrailMatcher({
      tileProvider: createMemoryRoadProvider([
        // Multi-track rail corridor running east-west at lat 52.5050..52.50516 (~18m station crossover)
        { kind: 'rail', coords: [[13.450, 52.5050], [13.462, 52.5050]] },
        { kind: 'rail', coords: [[13.462, 52.50516], [13.474, 52.50516]] },
        // Parallel surface arterial streets running closely alongside the rail corridor
        { kind: 'major_road', coords: [[13.450, 52.5054], [13.462, 52.5054], [13.474, 52.5054]] },
        { kind: 'medium_road', coords: [[13.450, 52.50565], [13.474, 52.50565]] },
      ]),
    });

    const [sbahnMatch] = await sbahnMatcher.matchTrails([
      {
        userId: 'sbahn-user',
        username: 'Ringbahn',
        latitude: 52.50502,
        longitude: 13.451,
        recordedAt: '2026-11-29T10:00:00.000Z',
        activity: 'automotive',
        speed: 15,
        accuracy: 15,
      },
      {
        userId: 'sbahn-user',
        username: 'Ringbahn',
        // Slightly noisy mid-viaduct ping drifting closer to parallel major_road (52.5054)
        latitude: 52.50525,
        longitude: 13.457,
        recordedAt: '2026-11-29T10:00:30.000Z',
        activity: 'automotive',
        speed: 16,
        accuracy: 25,
      },
      {
        userId: 'sbahn-user',
        username: 'Ringbahn',
        latitude: 52.50514,
        longitude: 13.464,
        recordedAt: '2026-11-29T10:01:05.000Z',
        activity: 'automotive',
        speed: 14,
        accuracy: 15,
      },
      {
        userId: 'sbahn-user',
        username: 'Ringbahn',
        latitude: 52.50517,
        longitude: 13.473,
        recordedAt: '2026-11-29T10:01:50.000Z',
        activity: 'automotive',
        speed: 15,
        accuracy: 15,
      },
    ]);

    expect(sbahnMatch.hasRoadMatches).toBe(true);
    expect(sbahnMatch.segments).toHaveLength(1);
    expect(sbahnMatch.segments[0].roadKind).toBe('rail');
    expect(sbahnMatch.segments[0].activityMode).toBe('transit');
  });
});
