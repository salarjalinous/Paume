import { surfaceFamily, type Court } from '@/lib/courts/types';

/** Map and list filters. Surfaces are alternatives (clay or hard); lights and indoor narrow further. */
export type CourtFilter = 'clay' | 'hard' | 'grass' | 'lights' | 'indoor';

export const FILTERS: readonly { id: CourtFilter; label: string }[] = [
  { id: 'clay', label: 'Clay' },
  { id: 'hard', label: 'Hard' },
  { id: 'grass', label: 'Grass' },
  { id: 'lights', label: 'Lights' },
  { id: 'indoor', label: 'Indoor' },
];

const SURFACE_FILTERS = new Set<CourtFilter>(['clay', 'hard', 'grass']);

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

export function matchesFilters(
  c: Pick<Court, 'surfaces' | 'lit' | 'indoor'>,
  filters: ReadonlySet<CourtFilter>,
): boolean {
  const surfaces = [...filters].filter((f) => SURFACE_FILTERS.has(f));
  if (surfaces.length > 0) {
    const families = new Set(c.surfaces.map(surfaceFamily));
    if (!surfaces.some((f) => families.has(f as 'clay' | 'hard' | 'grass'))) return false;
  }
  if (filters.has('lights') && c.lit !== true) return false;
  if (filters.has('indoor') && c.indoor !== true) return false;
  return true;
}

export function applyCourtFilters<T extends Pick<Court, 'name' | 'borough' | 'surfaces' | 'lit' | 'indoor'>>(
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
