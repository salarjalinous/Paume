// NYC Parks "Directory of Tennis Courts" (NYC Open Data dies-sqgi), published as
// https://www.nycgovparks.org/bigapps/DPR_Tennis_001.json.
//
// The field names below were not confirmed against a live download (the dev sandbox
// cannot reach nycgovparks.org). The mapper reads several spellings case-insensitively
// and the fetch step fails loudly if no record has coordinates, so the first workflow
// run either works or says exactly what changed. Update test/fixtures/nycparks.json from
// that run's artifact.

import { mapSurface, mergeSurfaces } from '../surface.ts';
import type { SeedCourt } from '../types.ts';

export type ParksRecord = Record<string, unknown>;

/**
 * NYC Parks outdoor permit season: first Saturday in April to the Sunday before
 * Thanksgiving. Stored as the narrowest window that is inside it every year
 * (April 7 to November 18), so points never land on a day the courts may be closed.
 */
export const NYC_PARKS_SEASON = { open: 407, close: 1118 } as const;

const BOROUGHS: Record<string, string> = {
  B: 'Brooklyn', M: 'Manhattan', Q: 'Queens', R: 'Staten Island', X: 'Bronx',
};

export function field(rec: ParksRecord, ...names: string[]): string | null {
  const lower = new Map(Object.keys(rec).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    const v = k ? rec[k] : undefined;
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return null;
}

/** Courts like "7", "7 courts", or "7 (2 clay)". */
export function parseCount(raw: string | null): number | null {
  const m = raw?.match(/\d+/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 200 ? n : null;
}

export function mapParksRecord(rec: ParksRecord): SeedCourt | null {
  const lat = Number(field(rec, 'lat', 'latitude'));
  const lng = Number(field(rec, 'lon', 'lng', 'longitude'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
  const name = field(rec, 'Name', 'Park_Name', 'Location_Name');
  const propId = field(rec, 'Prop_ID', 'PropID', 'GISPROPNUM', 'Park_ID');
  if (!name) return null;
  const kind = field(rec, 'Indoor_Outdoor', 'Type', 'Indoor') ?? '';
  const indoor = /indoor|bubble/i.test(kind) ? true : /outdoor/i.test(kind) ? false : null;
  const yearRound = indoor === true || /year.?round/i.test(field(rec, 'Info', 'Notes', 'Description') ?? '');
  const surfaceText = [field(rec, 'Tennis_Type', 'Surface', 'Court_Type'), field(rec, 'Info', 'Notes')].filter(Boolean).join(' ');
  const surfaces = mergeSurfaces(
    surfaceText.split(/[,/;&]| and /i).map((s) => mapSurface(s, { bareClayIsGreen: true })),
  );
  const sourceId = propId ? `${propId}:${name}` : `${lat.toFixed(5)},${lng.toFixed(5)}`;
  return {
    sourceName: 'nyc_parks',
    sourceId,
    sourceUrl: 'https://www.nycgovparks.org/facilities/tennis',
    sourceLicense: 'NYC Open Data terms of use',
    name,
    latitude: Math.round(lat * 1e6) / 1e6,
    longitude: Math.round(lng * 1e6) / 1e6,
    courtCount: parseCount(field(rec, 'Courts', 'Num_Courts', 'Number_of_Courts')),
    surfaces,
    indoor,
    lit: null,
    access: 'permit',
    status: 'open',
    // City-run public courts: approved on import. Check-ins at a court that is actually
    // closed land in the status review queue.
    reviewStatus: 'approved',
    reviewReason: null,
    seasonOpenMd: yearRound ? null : NYC_PARKS_SEASON.open,
    seasonCloseMd: yearRound ? null : NYC_PARKS_SEASON.close,
    borough: propId ? BOROUGHS[propId[0].toUpperCase()] ?? null : null,
    address: field(rec, 'Location', 'Address'),
    sourceRecord: rec,
  };
}

export function mapParks(json: unknown): SeedCourt[] {
  const list = Array.isArray(json) ? json : Array.isArray((json as { data?: unknown })?.data) ? (json as { data: unknown[] }).data : [];
  return list.map((r) => mapParksRecord(r as ParksRecord)).filter((c): c is SeedCourt => c !== null);
}
