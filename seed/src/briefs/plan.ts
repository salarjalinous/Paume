/**
 * Which courts a run researches (founder's choice, 2026-12-15: active courts weekly,
 * quiet courts every 4 weeks). Every court with no brief yet goes first, so every court
 * in all five boroughs has one after the first run.
 *
 * Active: a curated venue, a court whose last brief had 2 or more outside sources, or a
 * court with a verified Paume check-in in the last 30 days. Quiet courts are split into
 * 4 fixed groups by id; one group is due each week.
 */
import type { CourtForBrief } from './types.ts';

export const QUIET_GROUPS = 4;
/** A quiet court is never re-researched sooner than this, whatever its group says. */
export const QUIET_MIN_DAYS = 21;

export function isActive(c: CourtForBrief): boolean {
  return c.curated || (c.lastBrief?.sourceCount ?? 0) >= 2 || c.checkins30d > 0;
}

/** Fixed group 0 to 3 from the court id, so a court keeps its week. */
export function quietGroup(id: string): number {
  const n = Number.parseInt(id.replace(/-/g, '').slice(0, 8), 16);
  return Number.isFinite(n) ? n % QUIET_GROUPS : 0;
}

/** Weeks since Monday 1970-01-05, for an ISO date. */
export function weekIndex(isoDay: string): number {
  const days = Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / 86_400_000);
  return Math.floor((days - 4) / 7);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export type Planned = { court: CourtForBrief; why: 'new' | 'active' | 'quiet' | 'backfill' };

/**
 * Courts to research on `today` (New York date). A court already researched today is
 * skipped, so a re-run after a failure picks up where it stopped.
 */
export function planRun(courts: readonly CourtForBrief[], today: string, kind: 'weekly' | 'backfill'): Planned[] {
  const due = courts.filter((c) => c.lastBrief?.researchedOn !== today);
  if (kind === 'backfill') return due.map((court) => ({ court, why: 'backfill' }));
  const week = weekIndex(today) % QUIET_GROUPS;
  const fresh: Planned[] = [];
  const active: Planned[] = [];
  const quiet: Planned[] = [];
  for (const court of due) {
    // A held brief shows nothing, so the court is redone first, like a court with no brief.
    if (!court.lastBrief || court.lastBrief.held) fresh.push({ court, why: 'new' });
    else if (isActive(court)) active.push({ court, why: 'active' });
    else if (quietGroup(court.id) === week && daysBetween(court.lastBrief.researchedOn, today) >= QUIET_MIN_DAYS) {
      quiet.push({ court, why: 'quiet' });
    }
  }
  return [...fresh, ...active, ...quiet];
}
