import { hoursTodayLine } from '@/lib/courts/hours';
import { NYC_PARKS_SEASON } from '@/lib/courts/season';
import { ACCESS_LABELS, courtSummary, type Court } from '@/lib/courts/types';

/** Seed source ids in words, so a page never shows "nyc_parks". */
const SOURCE_LABELS: Record<string, string> = {
  nyc_parks: 'Court data from NYC Parks',
  paume_curated: 'Court details checked by Paume',
};

/**
 * Attribution line for a court's data source. OSM rows are ODbL and must say so
 * wherever they are shown (docs/decisions.md, OSM and Parks combine).
 */
export function sourceCredit(c: Pick<Court, 'sourceName' | 'sourceLicense'>): string {
  if (c.sourceLicense === 'ODbL-1.0') return '© OpenStreetMap contributors, ODbL';
  return SOURCE_LABELS[c.sourceName] ?? c.sourceName;
}

/** One-line status a player cares about before they go: open, season, access. */
export function courtStatusLine(c: Pick<Court, 'status' | 'inSeason' | 'access' | 'indoor'>): string {
  if (c.status === 'closed') return 'Closed';
  if (!c.inSeason) return 'Out of season, nets may be down';
  if (c.status === 'unknown') return `${ACCESS_LABELS[c.access]}. Opening hours not confirmed`;
  return ACCESS_LABELS[c.access];
}

/**
 * The court page's open-state line. Open in season, it is today's posted hours ("Open
 * today 6 AM to midnight", "Closed today") when the venue publishes them, else null: the
 * page's "Who can play" section carries the access rule, so the line does not repeat it.
 */
export function courtOpenLine(
  c: Pick<Court, 'status' | 'inSeason'> & Partial<Pick<Court, 'hours'>>,
  now: Date = new Date(),
): string | null {
  if (c.status === 'closed') return 'Closed';
  if (!c.inSeason) return 'Out of season, nets may be down';
  if (c.status === 'unknown') return 'Opening hours not confirmed';
  return hoursTodayLine(c.hours, now);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 407 is "Apr 7". */
export function monthDayLabel(md: number): string {
  return `${MONTHS[Math.floor(md / 100) - 1] ?? ''} ${md % 100}`.trim();
}

type OpenLineCourt = Pick<Court, 'status' | 'inSeason' | 'sourceName'> &
  Partial<Pick<Court, 'seasonOpenMd' | 'seasonCloseMd' | 'hours'>>;

/** The court's season, or the NYC Parks season for Parks rows loaded without one. */
function seasonOf(c: OpenLineCourt): { open: number; close: number } | null {
  if (c.seasonOpenMd != null && c.seasonCloseMd != null) return { open: c.seasonOpenMd, close: c.seasonCloseMd };
  if (c.seasonOpenMd === undefined && c.sourceName === 'nyc_parks') return NYC_PARKS_SEASON;
  return null;
}

/**
 * One short open line for list rows. Open in season, today's posted hours when the venue
 * publishes them ("Open today 6 AM to midnight", "Closed today"); otherwise from the status
 * and season the catalog has: "Open today, year round", "Open today, season ends Nov 18".
 * Also "Closed for the season, reopens Apr 7", "Closed", "Opening hours not confirmed".
 * Times are New York time, the venue's own clock.
 */
export function courtListOpenLine(c: OpenLineCourt, now: Date = new Date()): string {
  const season = seasonOf(c);
  if (c.status === 'closed') return 'Closed';
  if (!c.inSeason) return season ? `Closed for the season, reopens ${monthDayLabel(season.open)}` : 'Closed for the season';
  if (c.status === 'unknown') return 'Opening hours not confirmed';
  const today = hoursTodayLine(c.hours, now);
  if (today) return today;
  return season ? `Open today, season ends ${monthDayLabel(season.close)}` : 'Open today, year round';
}

/**
 * Small source label for list rows. OpenStreetMap data (ODbL) always carries its credit,
 * also on curated venues whose map pin came from OpenStreetMap.
 */
export function courtSourceLabel(c: Pick<Court, 'sourceName' | 'sourceLicense'>): string {
  const osm = c.sourceLicense === 'ODbL-1.0';
  if (c.sourceName === 'nyc_parks') return osm ? 'NYC Parks, map © OpenStreetMap contributors' : 'NYC Parks';
  if (c.sourceName === 'paume_curated') return osm ? 'Venue site, map © OpenStreetMap contributors' : 'Venue site';
  if (osm) return 'OpenStreetMap, © OpenStreetMap contributors';
  return c.sourceName;
}

export function courtSubtitle(c: Court, distance: string | null): string {
  return [courtSummary(c) || null, distance].filter(Boolean).join(', ');
}

/** Map and list credit for the whole catalog. */
export const CATALOG_CREDIT = 'Court data from NYC Parks and © OpenStreetMap contributors (ODbL)';
