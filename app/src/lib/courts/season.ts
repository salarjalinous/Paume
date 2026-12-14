/**
 * Client mirror of court_in_season (supabase/migrations/20261214000000_courts_catalog.sql).
 * Seasons are month-day numbers (April 7 is 407). A season may wrap the new year.
 * Null on both ends means year-round. The server's answer always wins; this
 * feeds the offline sample and copy only.
 */
export function monthDay(date: Date): number {
  return (date.getMonth() + 1) * 100 + date.getDate();
}

export function inSeason(openMd: number | null, closeMd: number | null, date: Date): boolean {
  if (openMd == null || closeMd == null) return true;
  const md = monthDay(date);
  return openMd <= closeMd ? md >= openMd && md <= closeMd : md >= openMd || md <= closeMd;
}

/** NYC Parks outdoor permit season, stored conservatively (seed/src/nycparks/map.ts). */
export const NYC_PARKS_SEASON = { open: 407, close: 1118 } as const;
