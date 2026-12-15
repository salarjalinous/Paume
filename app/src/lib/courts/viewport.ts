import { MAX_RADIUS_M, MAX_RESULTS, type NearbyCourt } from '@/lib/courts/nearby';
import type { Court, LatLng } from '@/lib/courts/types';
import { coarsen, distanceMeters } from '@/lib/geo/distance';

/** What the map shows right now: its center and the corners of the visible box. */
export type Viewport = { center: LatLng; ne: LatLng; sw: LatLng; zoom: number };

/** A circle the app already asked the server about. */
export type LoadedArea = { center: LatLng; radiusM: number };

/** Never ask for less than this, so small pans at street zoom do not each fire a request. */
export const MIN_LOAD_RADIUS_M = 1_500;

/** Courts kept in memory while browsing; past this the ones farthest from the view are dropped. */
export const MAX_KEPT_COURTS = 2_000;

type Position = readonly number[];

/** Builds a viewport from Mapbox's `onMapIdle` state ([lng, lat] positions). */
export function viewportFromMapState(center: Position, ne: Position, sw: Position, zoom: number): Viewport {
  const p = (pos: Position): LatLng => ({ latitude: pos[1], longitude: pos[0] });
  return { center: p(center), ne: p(ne), sw: p(sw), zoom };
}

/** Center to the farthest visible corner: the circle that covers the whole screen. */
export function visibleRadius(v: Viewport): number {
  return Math.max(distanceMeters(v.center, v.ne), distanceMeters(v.center, v.sw));
}

/** How far to ask around the center: a little past the screen edge, within the server's cap. */
export function loadRadius(v: Viewport): number {
  return Math.min(Math.max(visibleRadius(v) * 1.25, MIN_LOAD_RADIUS_M), MAX_RADIUS_M);
}

/** True when the screen shows more than one request can cover (zoomed out past about 10 km). */
export function isTooWide(v: Viewport): boolean {
  return visibleRadius(v) > MAX_RADIUS_M;
}

/**
 * The circle a finished request really covers. The server returns at most MAX_RESULTS courts,
 * nearest first; when it hits that cap, only out to the farthest court returned is complete.
 */
export function coveredArea(center: LatLng, radiusM: number, returned: readonly NearbyCourt[]): LoadedArea {
  if (returned.length < MAX_RESULTS) return { center, radiusM };
  const farthest = returned.reduce((m, c) => Math.max(m, c.distanceM), 0);
  return { center, radiusM: Math.min(radiusM, farthest) };
}

/**
 * True when some loaded circle already holds everything on screen (or, when zoomed out too
 * far, everything one request could fetch around the center), so no request is needed.
 */
export function isCovered(v: Viewport, areas: readonly LoadedArea[]): boolean {
  const need = Math.min(visibleRadius(v), MAX_RADIUS_M);
  return areas.some((a) => distanceMeters(v.center, a.center) + need <= a.radiusM * 1.02 + 50);
}

/** The point a request sends: the view center, coarsened like every map query (about 110 m). */
export function requestCenter(v: Viewport): LatLng {
  return coarsen(v.center);
}

/**
 * Adds newly loaded courts to the ones already shown, by id, newest data winning. Keeps at
 * most `cap` courts, dropping the ones farthest from `around`.
 */
export function mergeCourts(
  prev: ReadonlyMap<string, Court>,
  next: readonly Court[],
  around: LatLng,
  cap: number = MAX_KEPT_COURTS,
): Map<string, Court> {
  const merged = new Map(prev);
  for (const c of next) {
    // Strip the request-relative distance; the screen measures from its own point.
    const { distanceM: _d, ...court } = c as NearbyCourt;
    merged.set(c.id, court as Court);
  }
  if (merged.size <= cap) return merged;
  const kept = [...merged.values()]
    .sort((a, b) => distanceMeters(around, a.location) - distanceMeters(around, b.location))
    .slice(0, cap);
  return new Map(kept.map((c) => [c.id, c]));
}

/** Courts with their distance from `from`, nearest first. */
export function withDistanceFrom(courts: Iterable<Court>, from: LatLng): NearbyCourt[] {
  return [...courts]
    .map((c) => ({ ...c, distanceM: distanceMeters(from, c.location) }))
    .sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id));
}
