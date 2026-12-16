import { checkinSubtitle, surfaceCourtCounts } from '@/lib/checkin/describe';
import { buildStadium, checkinSurfaces, rowToCheckin, type MyCheckin } from '@/lib/checkin/mine';
import { goalSurfaces } from '@/lib/goals/goals';
import { monthLabel, requestContextLine } from '@/lib/social/requests';
import { distanceFromTapped, notHereLine, type Venue, type VenueRow } from '@/lib/venues/venues';

// Surface at mixed venues (blind test item 8), the "You're not at X" check (item 2), and the
// follow request line.

const checkin = (id: string, over: Partial<MyCheckin> = {}): MyCheckin => ({
  id,
  courtId: 'pptc',
  courtName: 'Prospect Park Tennis Center',
  surfaces: ['green_clay', 'hard'],
  borough: 'Brooklyn',
  playedOn: '2026-12-12',
  checkedInAt: new Date('2026-12-12T15:00:00'),
  status: 'verified',
  hidden: false,
  ...over,
});

describe('played surface', () => {
  it('a mixed venue with no answer counts no surface, never both', () => {
    const c = checkin('a', { playedSurface: null });
    expect(checkinSurfaces(c)).toEqual([]);
    const s = buildStadium([c]);
    expect(s.courts).toBe(1);
    expect(s.surfaces).toEqual([]);
    expect(surfaceCourtCounts(s.favorites)).toEqual({ hard: 0, clay: 0, grass: 0, carpet: 0 });
    expect(goalSurfaces(c)).toEqual([]);
    expect(checkinSubtitle(c)).toBe('12 Dec 2026');
  });

  it('an answer counts that one surface; two sessions on two surfaces count both, once each', () => {
    const clay = checkin('a', { playedSurface: 'green_clay' });
    const s1 = buildStadium([clay]);
    expect(s1.surfaces).toEqual(['clay']);
    expect(surfaceCourtCounts(s1.favorites)).toEqual({ hard: 0, clay: 1, grass: 0, carpet: 0 });
    expect(checkinSubtitle(clay)).toBe('12 Dec 2026 · Green clay');
    const s2 = buildStadium([clay, checkin('b', { playedSurface: 'hard', playedOn: '2026-12-13' })]);
    expect(s2.courts).toBe(1);
    expect(s2.surfaces).toEqual(['hard', 'clay']);
    expect(surfaceCourtCounts(s2.favorites)).toEqual({ hard: 1, clay: 1, grass: 0, carpet: 0 });
  });

  it('rows read without the field keep the court surfaces', () => {
    expect(checkinSurfaces(checkin('a'))).toEqual(['green_clay', 'hard']);
  });

  it('reads played_surface from the row', () => {
    const row = {
      id: 'k',
      court_id: 'pptc',
      played_on: '2026-12-12',
      checked_in_at: '2026-12-12T15:00:00Z',
      status: 'verified' as const,
      hide_from_activity: false,
      played_surface: null,
      courts: { name: 'Prospect Park Tennis Center', surfaces: ['green_clay', 'hard'] as MyCheckin['surfaces'], borough: 'Brooklyn' },
    };
    expect(rowToCheckin(row).playedSurface).toBeNull();
    expect(rowToCheckin({ ...row, played_surface: 'hard' }).playedSurface).toBe('hard');
  });
});

describe("you're not at the tapped court", () => {
  const row = (id: string, latitude: number, longitude: number): VenueRow => ({
    id,
    name: id,
    location: { latitude, longitude },
    courtCount: 6,
    surfaces: ['hard'],
    indoor: false,
    lit: false,
    access: 'permit',
    status: 'open',
    reviewStatus: 'approved',
    inSeason: true,
    borough: 'Manhattan',
    bookingUrl: null,
    sourceName: 'nyc_parks',
    sourceUrl: null,
    sourceLicense: 'NYC Open Data',
    seasonOpenMd: null,
    seasonCloseMd: null,
  });
  const centralPark = row('central', 40.7896, -73.9621);
  const pptc = { latitude: 40.6512, longitude: -73.9716, accuracyM: 8 };

  it('far from the tapped court: how far', () => {
    const d = distanceFromTapped(pptc, centralPark, null);
    expect(d).toBeGreaterThan(15000);
    expect(notHereLine('Central Park Tennis Center', '9.6 mi')).toBe(
      "You're not at Central Park Tennis Center (9.6 mi away). A check-in records the court you are on.",
    );
  });

  it('within any reach the server allows: nothing to say', () => {
    expect(distanceFromTapped({ latitude: 40.7896, longitude: -73.9621, accuracyM: 8 }, centralPark, null)).toBeNull();
    // 550 m off with a 50 m fix: the server could still match a 500 m geofence plus 100 m.
    expect(distanceFromTapped({ latitude: 40.79455, longitude: -73.9621, accuracyM: 50 }, centralPark, null)).toBeNull();
    expect(distanceFromTapped({ latitude: 40.79455, longitude: -73.9621, accuracyM: 5 }, centralPark, null)).not.toBeNull();
  });

  it('at a twin venue, standing at the sibling row is being there', () => {
    const outdoor = row('outdoor', 40.72, -73.95);
    // The bubble row listed 700 m away (a large site): the player at the bubble is at the venue.
    const bubble = row('bubble', 40.7263, -73.95);
    const venue: Venue = { id: 'v', name: 'Big Park', rows: [outdoor, bubble] };
    const atBubble = { latitude: 40.7263, longitude: -73.95, accuracyM: 8 };
    expect(distanceFromTapped(atBubble, outdoor, null)).not.toBeNull();
    expect(distanceFromTapped(atBubble, outdoor, venue)).toBeNull();
  });
});

describe('follow request context', () => {
  it('counts only, in plain words', () => {
    expect(requestContextLine({ mutualFriends: 2, joinedMonth: '2026-11', checkins: 14 })).toBe(
      '2 friends in common · Joined Nov 2026 · 14 check-ins',
    );
    expect(requestContextLine({ mutualFriends: 1, joinedMonth: null, checkins: 1 })).toBe('1 friend in common · 1 check-in');
    expect(requestContextLine({ mutualFriends: 0, joinedMonth: '2026-12', checkins: 0 })).toBe(
      'No friends in common · Joined Dec 2026 · 0 check-ins',
    );
    expect(monthLabel('2026-13')).toBeNull();
  });
});
