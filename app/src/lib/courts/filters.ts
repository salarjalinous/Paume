import { type Court, type CourtAccess, type CourtSurface } from '@/lib/courts/types';

/**
 * Map and list filters. Surfaces are alternatives (clay or hard), and so are the access
 * groups (public or pay to play); every other filter narrows further. The server runs the
 * same filters in `find_courts` (supabase/migrations/20261224000000_discovery_search.sql),
 * so a filter covers 10 km, not only the courts the app has loaded.
 */
export type CourtFilter = 'open' | 'indoor' | 'clay' | 'hard' | 'grass' | 'lights' | 'public' | 'paid' | 'members';

export const FILTERS: readonly { id: CourtFilter; label: string; hint: string }[] = [
  { id: 'open', label: 'Open today', hint: 'Open and in season today' },
  { id: 'indoor', label: 'Indoor', hint: 'Indoor courts and winter bubbles' },
  { id: 'clay', label: 'Clay', hint: 'Red or green clay' },
  { id: 'hard', label: 'Hard', hint: 'Hard courts' },
  { id: 'grass', label: 'Grass', hint: 'Grass courts' },
  { id: 'lights', label: 'Lights', hint: 'Courts with lights' },
  { id: 'public', label: 'Public', hint: 'Free or NYC Parks permit, no hourly fee' },
  { id: 'paid', label: 'Pay to play', hint: 'Book and pay by the hour' },
  { id: 'members', label: 'Clubs', hint: 'Members clubs' },
];

const SURFACES: Partial<Record<CourtFilter, readonly CourtSurface[]>> = {
  clay: ['clay', 'green_clay'],
  hard: ['hard'],
  grass: ['grass', 'artificial_grass'],
};

/** Public means no hourly court fee: free courts and NYC Parks permit courts. */
const ACCESS: Partial<Record<CourtFilter, readonly CourtAccess[]>> = {
  public: ['public', 'permit'],
  paid: ['pay_and_play'],
  members: ['members'],
};

/** The filters as `find_courts` arguments. Null means "any". */
export type FindFilters = {
  surfaces: CourtSurface[] | null;
  indoor: boolean | null;
  lit: boolean | null;
  access: CourtAccess[] | null;
  openToday: boolean;
};

export function toFindFilters(filters: ReadonlySet<CourtFilter>): FindFilters {
  const surfaces = [...filters].flatMap((f) => SURFACES[f] ?? []);
  const access = [...filters].flatMap((f) => ACCESS[f] ?? []);
  return {
    surfaces: surfaces.length ? surfaces : null,
    indoor: filters.has('indoor') ? true : null,
    lit: filters.has('lights') ? true : null,
    access: access.length ? access : null,
    openToday: filters.has('open'),
  };
}

/**
 * Filters from a route param ("open" or "open,indoor"), so another screen can open the
 * list already filtered (Home's "See all on the map" opens it with Open today on).
 * Unknown ids are ignored.
 */
export function filtersFromParam(param: string | string[] | undefined): Set<CourtFilter> {
  const raw = (Array.isArray(param) ? param.join(',') : (param ?? '')).split(',');
  return new Set(FILTERS.filter((f) => raw.includes(f.id)).map((f) => f.id));
}

/** A stable key for a filter set, for effects and caches. */
export function filterKey(filters: ReadonlySet<CourtFilter>): string {
  return FILTERS.filter((f) => filters.has(f.id))
    .map((f) => f.id)
    .join(',');
}

/** Lower case, accents and punctuation removed: "Parc Jeanne-Mance" matches "jeanne mance". */
export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchesQuery(c: Pick<Court, 'name' | 'borough'>, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  const hay = normalizeText(`${c.name} ${c.borough ?? ''}`);
  return q.split(' ').every((word) => hay.includes(word));
}

type Filterable = Pick<Court, 'surfaces' | 'lit' | 'indoor'> & Partial<Pick<Court, 'access' | 'status' | 'inSeason'>>;

/** Client mirror of the `find_courts` filters, for courts already loaded on the map. */
export function matchesFilters(c: Filterable, filters: ReadonlySet<CourtFilter>): boolean {
  const f = toFindFilters(filters);
  if (f.surfaces && !c.surfaces.some((s) => f.surfaces!.includes(s))) return false;
  if (f.lit && c.lit !== true) return false;
  if (f.indoor && c.indoor !== true) return false;
  if (f.access && (!c.access || !f.access.includes(c.access))) return false;
  if (f.openToday && !(c.status === 'open' && c.inSeason === true)) return false;
  return true;
}

export function applyCourtFilters<T extends Filterable & Pick<Court, 'name' | 'borough'>>(
  courts: readonly T[],
  filters: ReadonlySet<CourtFilter>,
  query: string,
): T[] {
  return courts.filter((c) => matchesFilters(c, filters) && matchesQuery(c, query));
}

export function toggleFilter(filters: ReadonlySet<CourtFilter>, f: CourtFilter): Set<CourtFilter> {
  const next = new Set(filters);
  if (next.has(f)) next.delete(f);
  else next.add(f);
  return next;
}
