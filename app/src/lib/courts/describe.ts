import { ACCESS_LABELS, courtSummary, type Court } from '@/lib/courts/types';

/**
 * Attribution line for a court's data source. OSM rows are ODbL and must say so
 * wherever they are shown (docs/decisions.md, OSM and Parks combine).
 */
export function sourceCredit(c: Pick<Court, 'sourceName' | 'sourceLicense'>): string {
  if (c.sourceLicense === 'ODbL-1.0') return '© OpenStreetMap contributors, ODbL';
  return c.sourceName;
}

/** One-line status a player cares about before they go: open, season, access. */
export function courtStatusLine(c: Pick<Court, 'status' | 'inSeason' | 'access' | 'indoor'>): string {
  if (c.status === 'closed') return 'Closed';
  if (!c.inSeason) return 'Out of season, nets may be down';
  if (c.status === 'unknown') return `${ACCESS_LABELS[c.access]}. Opening hours not confirmed`;
  return ACCESS_LABELS[c.access];
}

/**
 * The court page's open-state line. Null when the court is open in season: the page's
 * "Who can play" section carries the access rule, so the line does not repeat it.
 */
export function courtOpenLine(c: Pick<Court, 'status' | 'inSeason'>): string | null {
  if (c.status === 'closed') return 'Closed';
  if (!c.inSeason) return 'Out of season, nets may be down';
  if (c.status === 'unknown') return 'Opening hours not confirmed';
  return null;
}

export function courtSubtitle(c: Court, distance: string | null): string {
  return [courtSummary(c) || null, distance].filter(Boolean).join(', ');
}

/** Map and list credit for the whole catalog. */
export const CATALOG_CREDIT = 'Court data from NYC Parks and © OpenStreetMap contributors (ODbL)';
