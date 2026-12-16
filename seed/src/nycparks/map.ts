// NYC Parks tennis courts from NYC Open Data:
// - Athletic Facilities (qnem-b8re): one row per court, with a WGS84 polygon, surface,
//   lights, status, and the park's property number (gispropnum).
// - Parks Properties (enfh-gkve): the park's public name (signname) and location text.
//
// The older "Directory of Tennis Courts" file (nycgovparks.org/bigapps/DPR_Tennis_001.json)
// answers HTTP 405 to GitHub Actions and was last refreshed in 2011 (docs/decisions.md).
//
// Courts are grouped into sites (Paume stores a site, not each court): courts in the same
// park whose centers are within SITE_LINK_M of each other form one site.

import { clusterByDistance } from '../geo.ts';
import { NYC_PARKS_HOURS } from '../hours.ts';
import { NYC_PARKS_FEES_CHECKED_ON, NYC_PARKS_OPERATOR, nycParksAccessNote, nycParksPrices } from '../prices.ts';
import { mergeSurfaces } from '../surface.ts';
import type { CourtSurface, SeedCourt } from '../types.ts';

export const FACILITIES_URL = 'https://data.cityofnewyork.us/resource/qnem-b8re.json';
export const PROPERTIES_URL = 'https://data.cityofnewyork.us/resource/enfh-gkve.json';

/** SoQL filter for active tennis courts in Athletic Facilities. */
export const TENNIS_WHERE = "(primary_sport='TNS' OR dimensions='Tennis') AND featurestatus='Active'";

/** Courts in one park closer than this (center to center, chained) are one site. */
export const SITE_LINK_M = 120;

/**
 * NYC Parks outdoor permit season: first Saturday in April to the Sunday before
 * Thanksgiving. Stored as the narrowest window that is inside it every year
 * (April 7 to November 18), so points never land on a day the courts may be closed.
 */
export const NYC_PARKS_SEASON = { open: 407, close: 1118 } as const;

const BOROUGHS: Record<string, string> = {
  B: 'Brooklyn', M: 'Manhattan', Q: 'Queens', R: 'Staten Island', X: 'Bronx',
};

export type FacilityRecord = {
  gispropnum?: string;
  system?: string;
  surface_type?: string;
  field_lighted?: boolean | string;
  borough?: string;
  multipolygon?: { type: string; coordinates: number[][][][] };
  [k: string]: unknown;
};

export type PropertyRecord = { gispropnum?: string; signname?: string; location?: string };

/**
 * Parks surface names to Paume surfaces. NYC Parks clay courts are Har-Tru (green clay).
 * Rubber and Mondo are cushioned hard courts in a tennis setting.
 */
export function mapParksSurface(raw: string | null | undefined): CourtSurface {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s === 'clay') return 'green_clay';
  if (['asphalt', 'hard top', 'concrete', 'rubber', 'mondo', 'acrylic'].includes(s)) return 'hard';
  if (s === 'natural') return 'grass';
  if (s === 'synthetic') return 'artificial_grass';
  return 'unknown';
}

/** Mean of a polygon's outer ring vertices (closing vertex excluded). Good enough for a court. */
export function polygonCenter(mp: FacilityRecord['multipolygon']): { lat: number; lng: number } | null {
  const ring = mp?.coordinates?.[0]?.[0];
  if (!ring || ring.length < 3) return null;
  const pts = ring.length > 3 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  let lng = 0;
  let lat = 0;
  for (const [x, y] of pts) {
    lng += x;
    lat += y;
  }
  lng /= pts.length;
  lat /= pts.length;
  return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0 ? { lat, lng } : null;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const isTrue = (v: unknown) => v === true || v === 'true';

/** "Riverside Park" with 2 sites becomes "Riverside Park, north courts" and ", south courts". */
function siteNames(base: string, centers: Array<{ lat: number; lng: number }>): string[] {
  if (centers.length === 1) return [base];
  const lats = centers.map((c) => c.lat);
  const lngs = centers.map((c) => c.lng);
  const nsSpread = Math.max(...lats) - Math.min(...lats);
  const ewSpread = (Math.max(...lngs) - Math.min(...lngs)) * Math.cos((lats[0] * Math.PI) / 180);
  const byNs = nsSpread >= ewSpread;
  if (centers.length === 2) {
    const [a, b] = centers;
    const firstIsMax = byNs ? a.lat > b.lat : a.lng > b.lng;
    const [hi, lo] = byNs ? ['north', 'south'] : ['east', 'west'];
    return firstIsMax ? [`${base}, ${hi} courts`, `${base}, ${lo} courts`] : [`${base}, ${lo} courts`, `${base}, ${hi} courts`];
  }
  const order = centers
    .map((c, i) => ({ i, key: byNs ? -c.lat : c.lng }))
    .sort((x, y) => x.key - y.key)
    .map((x) => x.i);
  const names = new Array<string>(centers.length);
  order.forEach((idx, rank) => (names[idx] = `${base}, courts ${rank + 1} of ${centers.length}`));
  return names;
}

/** Groups Athletic Facilities court rows into Paume court sites. */
export function mapParks(facilities: FacilityRecord[], properties: PropertyRecord[]): SeedCourt[] {
  const props = new Map(properties.filter((p) => p.gispropnum).map((p) => [p.gispropnum!.toUpperCase(), p]));
  const byPark = new Map<string, Array<{ rec: FacilityRecord; lat: number; lng: number }>>();
  for (const rec of facilities) {
    const park = rec.gispropnum?.trim().toUpperCase();
    const c = polygonCenter(rec.multipolygon);
    if (!park || !c) continue;
    byPark.set(park, [...(byPark.get(park) ?? []), { rec, ...c }]);
  }

  const out: SeedCourt[] = [];
  for (const [park, courts] of [...byPark.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const prop = props.get(park);
    const groups = clusterByDistance(courts, SITE_LINK_M).map((idx) => idx.map((i) => courts[i]));
    const centers = groups.map((g) => ({
      lat: g.reduce((s, c) => s + c.lat, 0) / g.length,
      lng: g.reduce((s, c) => s + c.lng, 0) / g.length,
    }));
    const base = prop?.signname?.trim() || `NYC Parks ${park}`;
    const names = siteNames(base, centers);
    groups.forEach((g, gi) => {
      const systems = g.map((c) => c.rec.system ?? '').filter(Boolean).sort();
      // Stable across runs while the same courts exist: park plus its first court id.
      const sourceId = `${park}:${systems[0] ?? `${round6(centers[gi].lat)},${round6(centers[gi].lng)}`}`;
      const letter = (g[0].rec.borough ?? park[0]).toUpperCase()[0];
      out.push({
        sourceName: 'nyc_parks',
        sourceId,
        sourceUrl: `https://www.nycgovparks.org/parks/${park.toLowerCase()}`,
        sourceLicense: 'NYC Open Data terms of use',
        name: names[gi],
        latitude: round6(centers[gi].lat),
        longitude: round6(centers[gi].lng),
        courtCount: g.length,
        surfaces: mergeSurfaces(g.map((c) => mapParksSurface(c.rec.surface_type))),
        indoor: false,
        lit: g.some((c) => isTrue(c.rec.field_lighted)),
        access: 'permit',
        status: 'open',
        // City-run public courts: approved on import. Check-ins at a court that is actually
        // closed land in the status review queue.
        reviewStatus: prop ? 'approved' : 'needs_review',
        reviewReason: prop ? null : 'park name not found in Parks Properties',
        seasonOpenMd: NYC_PARKS_SEASON.open,
        seasonCloseMd: NYC_PARKS_SEASON.close,
        borough: BOROUGHS[letter] ?? null,
        address: prop?.location?.trim() || null,
        // Who runs it and what it costs: the citywide permit rules, plus the reservation fee
        // only at the parks that take reservations (docs/specs/court-access.md).
        operator: NYC_PARKS_OPERATOR,
        accessNote: nycParksAccessNote(prop?.signname),
        accessCheckedOn: NYC_PARKS_FEES_CHECKED_ON,
        prices: nycParksPrices(prop?.signname),
        // "8:00 a.m. to dusk" has no fixed close, so Parks hours stay unknown (src/hours.ts).
        hours: NYC_PARKS_HOURS,
        sourceRecord: { gispropnum: park, systems, surfaceTypes: [...new Set(g.map((c) => c.rec.surface_type ?? null))] },
      });
    });
  }
  return out;
}
