import { applyCourtFilters, matchesQuery, normalizeText, toggleFilter, type CourtFilter } from '@/lib/courts/filters';
import type { Court } from '@/lib/courts/types';

type C = Pick<Court, 'name' | 'borough' | 'surfaces' | 'lit' | 'indoor'>;
const courts: C[] = [
  { name: 'Central Park Tennis Center', borough: 'Manhattan', surfaces: ['green_clay'], lit: false, indoor: false },
  { name: 'McCarren Park', borough: 'Brooklyn', surfaces: ['hard'], lit: true, indoor: false },
  { name: 'Parc Jeanne-Mance', borough: null, surfaces: ['hard'], lit: false, indoor: false },
  { name: 'Sutton East', borough: 'Manhattan', surfaces: ['clay', 'hard'], lit: true, indoor: true },
];
const names = (f: CourtFilter[], q = '') => applyCourtFilters(courts, new Set(f), q).map((c) => c.name);

describe('court filters', () => {
  it('shows everything with no filters', () => {
    expect(names([])).toHaveLength(4);
  });

  it('treats surfaces as alternatives, with green clay counted as clay', () => {
    expect(names(['clay'])).toEqual(['Central Park Tennis Center', 'Sutton East']);
    expect(names(['clay', 'hard'])).toHaveLength(4);
  });

  it('narrows by lights and indoor', () => {
    expect(names(['lights'])).toEqual(['McCarren Park', 'Sutton East']);
    expect(names(['hard', 'indoor'])).toEqual(['Sutton East']);
  });

  it('searches name and borough, ignoring accents, case and punctuation', () => {
    expect(normalizeText('Parc Jeanne-Mance')).toBe('parc jeanne mance');
    expect(matchesQuery({ name: 'Café Courts', borough: null }, 'cafe')).toBe(true);
    expect(names([], 'jeanne mance')).toEqual(['Parc Jeanne-Mance']);
    expect(names([], 'brooklyn')).toEqual(['McCarren Park']);
    expect(names(['indoor'], 'manhattan')).toEqual(['Sutton East']);
  });

  it('toggles a filter without changing the original set', () => {
    const a = new Set<CourtFilter>(['clay']);
    const b = toggleFilter(a, 'hard');
    expect([...b].sort()).toEqual(['clay', 'hard']);
    expect([...toggleFilter(b, 'clay')]).toEqual(['hard']);
    expect([...a]).toEqual(['clay']);
  });
});
