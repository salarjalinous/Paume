import type { Court } from '@/lib/courts/types';
import type { MyHit } from '@/lib/hits/api';
import { nextHit, playableSaved } from '@/lib/home/plans';
import type { SavedCourt } from '@/lib/saved/saved';
import { indexVenues, type VenueRow } from '@/lib/venues/venues';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const NOW = new Date('2026-12-16T15:00:00Z');

const hit = (code: string, startsAt: string, extra: Partial<MyHit> = {}): MyHit => ({
  code,
  status: 'open',
  startsAt: new Date(startsAt),
  durationMin: 60,
  courtId: 'c1',
  courtName: 'Court',
  venueName: null,
  role: 'in',
  spots: 2,
  playersIn: 1,
  ...extra,
});

const court = (id: string, extra: Partial<VenueRow> = {}): VenueRow => ({
  id,
  name: `Court ${id}`,
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 4,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Brooklyn',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  seasonOpenMd: null,
  seasonCloseMd: null,
  ...extra,
});

const saved = (courtId: string, venueId: string | null = null): SavedCourt => ({
  courtId,
  kind: 'want_to_play',
  note: null,
  createdAt: '2026-12-10T00:00:00Z',
  venueId,
});

describe('next hit', () => {
  it('is the soonest hit still on: not cancelled, not over', () => {
    const hits = [
      hit('over', '2026-12-16T13:00:00Z'),
      hit('cancelled', '2026-12-16T16:00:00Z', { status: 'cancelled' }),
      hit('later', '2026-12-18T16:00:00Z'),
      hit('playing', '2026-12-16T14:30:00Z'),
    ];
    expect(nextHit(hits, NOW)?.code).toBe('playing');
    expect(nextHit([hits[0], hits[1]], NOW)).toBeNull();
  });
});

describe('saved courts open this week', () => {
  it('keeps open and unconfirmed courts, drops closed, out of season and hidden ones', () => {
    const byId = new Map<string, Court>([
      ['open', court('open')],
      ['unconfirmed', court('unconfirmed', { status: 'unknown' })],
      ['resting', court('resting', { inSeason: false })],
      ['closed', court('closed', { status: 'closed' })],
      ['private', court('private', { access: 'private' })],
    ]);
    const list = ['resting', 'open', 'missing', 'closed', 'private', 'unconfirmed'].map((id) => saved(id));
    const out = playableSaved(list, (id) => byId.get(id) ?? null, new Map());
    expect(out.map((p) => p.court.id)).toEqual(['open', 'unconfirmed']);
  });

  it('a saved Parks court whose bubble is up counts through the bubble, named for the venue', () => {
    const outdoor = court('outdoor', {
      inSeason: false,
      seasonOpenMd: 407,
      seasonCloseMd: 1118,
    });
    const bubble = court('bubble', {
      indoor: true,
      access: 'pay_and_play',
      seasonOpenMd: 1015,
      seasonCloseMd: 415,
    });
    const venues = indexVenues([{ id: 'v1', name: 'McCarren Tennis Center', rows: [outdoor, bubble] }]);
    const out = playableSaved([saved('outdoor', 'v1')], (id) => (id === 'outdoor' ? outdoor : null), venues);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      name: 'McCarren Tennis Center',
      court: { id: 'bubble' },
    });
  });
});
