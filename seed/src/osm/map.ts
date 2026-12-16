// OpenStreetMap tennis pitches to Paume court sites.
// Data: (c) OpenStreetMap contributors, ODbL 1.0. Attribution is required wherever the
// data is shown (map footer and court detail).

import { clusterByDistance } from '../geo.ts';
import { mapSurface, mergeSurfaces } from '../surface.ts';
import type { CourtAccess, SeedCourt } from '../types.ts';

/** Overpass `out center tags` element. */
export type OsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

/** Overpass QL for tennis pitches in a bounding box (south, west, north, east). */
/**
 * Public Overpass instances, tried in order when one is down (502s from the main instance
 * stopped the 2026-12-16 seed run). All serve the same OpenStreetMap data (ODbL); listed on
 * wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances.
 */
export const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
] as const;

/** Tries each URL in order and returns the first OK answer, or the last failure. */
export async function firstOk(
  urls: readonly string[],
  get: (url: string) => Promise<Response>,
  warn: (msg: string) => void = console.warn,
): Promise<Response> {
  let last: Response | undefined;
  for (const url of urls) {
    try {
      const res = await get(url);
      if (res.ok) return res;
      warn(`HTTP ${res.status} from ${new URL(url).host}; trying the next Overpass instance`);
      last = res;
    } catch (e) {
      warn(`${new URL(url).host} failed (${(e as Error).message}); trying the next Overpass instance`);
    }
  }
  if (last) return last;
  throw new Error('Overpass: every instance failed');
}

export function overpassQuery(bbox: [number, number, number, number]): string {
  const b = bbox.join(',');
  return `[out:json][timeout:120];
(
  nwr["leisure"="pitch"]["sport"~"(^|;)tennis(;|$)"](${b});
  nwr["leisure"="sports_centre"]["sport"~"(^|;)tennis(;|$)"](${b});
);
out center tags;`;
}

/** Pitches closer than this belong to the same site (a park's court block). */
export const SITE_CLUSTER_M = 45;

export function isTennis(tags: Record<string, string> | undefined): boolean {
  return !!tags && /(^|;)tennis(;|$)/.test(tags.sport ?? '');
}

/**
 * OSM access tag to Paume access. Anything private-looking hides the court (Rule 1);
 * a missing tag stays unknown and needs review before it can earn points (Rule 4).
 */
export function mapAccess(tags: Record<string, string>): CourtAccess {
  const a = (tags.access ?? '').toLowerCase();
  if (['private', 'no', 'residents'].includes(a)) return 'private';
  if (a === 'customers' || tags.fee === 'yes') return 'pay_and_play';
  if (a === 'members' || tags.club === 'tennis' || tags.club === 'sport') return 'members';
  if (['yes', 'public', 'permissive'].includes(a)) return 'public';
  if (tags.school || /school|college|university/i.test(tags.operator ?? '')) return 'school';
  return 'unknown';
}

/**
 * Names, operators or tags that suggest residents-only, hotel or otherwise private courts.
 * NYCHA developments are named "... Houses"; their courts are for residents.
 */
const PRIVATE_LOOKING = /\b(condo(minium)?s?|co-?op|apartments?|residences?|residents?|residential|houses|towers?|homeowners?|hoa|private|hotel|resort|housing authority|nycha)\b/i;
const SCHOOL_NAME = /\b(school|college|university|yeshiva)\b|\b(p|i|m|j\.?h|h)\.?\s?s\.?\s?\d+\b/i;

/**
 * Why an OSM site must not show to players, or null (docs/decisions.md, winter catalog
 * entry, founder decision D2). Unnamed courts are mostly residential, hotel or school
 * courts; school courts are locked or members-only for most hours; private-looking courts
 * risk Rule 1. Hidden sites load as review_status 'rejected': RLS and isVisibleCourt
 * already keep rejected rows away from clients.
 */
export function hideReason(name: string | null, access: CourtAccess, tags: Array<Record<string, string>>): string | null {
  if (!name) return 'hidden: no name';
  if (access === 'school' || SCHOOL_NAME.test(name)) return 'hidden: school courts';
  const texts = [name, ...tags.flatMap((t) => [t.operator ?? '', t.owner ?? ''])];
  if (texts.some((t) => PRIVATE_LOOKING.test(t))) return 'hidden: looks private';
  if (tags.some((t) => /roof/i.test(t.location ?? ''))) return 'hidden: rooftop, looks private';
  return null;
}

const point = (e: OsmElement) => (e.center ? { lat: e.center.lat, lng: e.center.lon } : { lat: e.lat ?? NaN, lng: e.lon ?? NaN });

const yesNo = (v: string | undefined): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

/** Most restrictive access in a site wins, so one private pitch hides the group. */
const ACCESS_ORDER: CourtAccess[] = ['private', 'school', 'members', 'pay_and_play', 'permit', 'public', 'unknown'];

export function mapOsmSites(elements: OsmElement[]): SeedCourt[] {
  const pitches = elements.filter((e) => isTennis(e.tags) && Number.isFinite(point(e).lat) && Number.isFinite(point(e).lng));
  const groups = clusterByDistance(pitches.map(point), SITE_CLUSTER_M);
  return groups.map((idx) => {
    const members = idx.map((i) => pitches[i]);
    const pts = members.map(point);
    const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const lng = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
    const tags = members.map((m) => m.tags ?? {});
    const named = tags.find((t) => t.name)?.name ?? null;
    const accesses = tags.map(mapAccess);
    const access = ACCESS_ORDER.find((a) => a !== 'unknown' && accesses.includes(a)) ?? 'unknown';
    const centre = members.find((m) => m.tags?.leisure === 'sports_centre');
    // A sports centre is one element for many courts; a pitch is usually one court.
    const pitchCount = members.filter((m) => m.tags?.leisure === 'pitch').length;
    const declared = Number(centre?.tags?.courts ?? NaN);
    const courtCount = Number.isFinite(declared) && declared > 0 ? declared : pitchCount || null;
    const indoorFlags = tags.map((t) => yesNo(t.indoor) ?? yesNo(t.covered));
    const litFlags = tags.map((t) => yesNo(t.lit));
    const key = members.map((m) => `${m.type[0]}${m.id}`).sort()[0];
    const hidden = hideReason(named, access, tags);
    const reasons = [
      hidden,
      access === 'unknown' ? 'access not tagged' : null,
    ].filter(Boolean);
    return {
      sourceName: 'osm',
      sourceId: key,
      sourceUrl: `https://www.openstreetmap.org/${members[0].type}/${members[0].id}`,
      sourceLicense: 'ODbL-1.0',
      name: named ?? 'Tennis courts',
      latitude: Math.round(lat * 1e6) / 1e6,
      longitude: Math.round(lng * 1e6) / 1e6,
      courtCount,
      surfaces: mergeSurfaces(tags.map((t) => mapSurface(t.surface))),
      indoor: indoorFlags.includes(true) ? true : indoorFlags.includes(false) ? false : null,
      lit: litFlags.includes(true) ? true : litFlags.includes(false) ? false : null,
      access,
      status: 'unknown',
      // OSM imports always get a person's look before they can earn points (Rule 4).
      // Risky ones are hidden from players outright (rejected) until a person rescues them.
      reviewStatus: hidden ? 'rejected' : 'needs_review',
      reviewReason: reasons.join('; ') || 'osm import',
      seasonOpenMd: null,
      seasonCloseMd: null,
      borough: null,
      address: null,
      sourceRecord: members.map((m) => ({ type: m.type, id: m.id, tags: m.tags ?? {} })),
    } satisfies SeedCourt;
  });
}
