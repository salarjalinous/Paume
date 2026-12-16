import { buildStadium, rowToCheckin, type MyCheckin } from '@/lib/checkin/mine';
import type { NearbyCourt } from '@/lib/courts/nearby';
import type { Court } from '@/lib/courts/types';
import { venuesFromRows, type CourtVenueRow } from '@/lib/venues/api';
import {
  checkinSwapNotice,
  collapseByVenue,
  expectedCheckinRow,
  indexVenues,
  listName,
  monthDayLabel,
  pickInRange,
  recordedElsewhereLine,
  venueOf,
  venueSeasonLine,
  type Venue,
  type VenueRow,
} from '@/lib/venues/venues';

const court = (id: string, over: Partial<VenueRow> = {}): VenueRow => ({
  id,
  name: id,
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 6,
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
  ...over,
});
const near = (c: Court, distanceM: number): NearbyCourt => ({ ...c, distanceM });

// Winter at McCarren: the outdoor Parks row is out of season, the bubble is open.
const outdoorW = court('outdoor', { name: 'McCarren Park', inSeason: false, seasonOpenMd: 407, seasonCloseMd: 1118 });
const bubbleW = court('bubble', {
  name: 'McCarren Tennis Center',
  indoor: true,
  access: 'pay_and_play',
  seasonOpenMd: 1015,
  seasonCloseMd: 427,
});
const winter: Venue = { id: 'v1', name: 'McCarren Tennis Center', rows: [bubbleW, outdoorW] };
// Summer: the reverse.
const outdoorS = { ...outdoorW, inSeason: true };
const bubbleS = { ...bubbleW, inSeason: false };
const summer: Venue = { id: 'v1', name: 'McCarren Tennis Center', rows: [bubbleS, outdoorS] };

describe('venue grouping', () => {
  it('lists a venue once, by its open row, where its first row was', () => {
    const lone = near(court('lone'), 10);
    const list = [near(outdoorW, 3), lone, near(bubbleW, 6)];
    expect(collapseByVenue(list, indexVenues([winter])).map((c) => c.id)).toEqual(['bubble', 'lone']);
    const summerList = [near(outdoorS, 3), lone, near(bubbleS, 6)];
    expect(collapseByVenue(summerList, indexVenues([summer])).map((c) => c.id)).toEqual(['outdoor', 'lone']);
  });
  it('breaks ties by distance and leaves courts without a venue alone', () => {
    const bothOpen: Venue = { ...winter, rows: [{ ...outdoorS }, { ...bubbleW }] };
    const list = [near(bubbleW, 40), near(outdoorS, 12)];
    expect(collapseByVenue(list, indexVenues([bothOpen])).map((c) => c.id)).toEqual(['outdoor']);
    expect(collapseByVenue(list, new Map()).map((c) => c.id)).toEqual(['bubble', 'outdoor']);
  });
  it('a venue with one visible row is just a court', () => {
    const single: Venue = { id: 'v2', name: 'Venue', rows: [court('a')] };
    expect(venueOf(indexVenues([single]), 'a')).toBeNull();
    expect(listName(court('a', { name: 'Row name' }), indexVenues([single]))).toBe('Row name');
    expect(listName(outdoorW, indexVenues([winter]))).toBe('McCarren Tennis Center');
  });
  it('summarizes sibling seasons, outdoor first', () => {
    expect(venueSeasonLine(winter)).toBe('Outdoor closed until Apr 7, bubble open now');
    expect(venueSeasonLine(summer)).toBe('Outdoor open now, bubble closed until Oct 15');
    expect(venueSeasonLine(null)).toBeNull();
    // Two rows of the same kind go by name; closed and unconfirmed rows say so.
    const two: Venue = {
      id: 'v3',
      name: 'St. Mary’s Park',
      rows: [court('n', { name: 'North courts', status: 'closed' }), court('s', { name: 'South courts', status: 'unknown' })],
    };
    expect(venueSeasonLine(two)).toBe('North courts closed, South courts hours not confirmed');
    const indoor: Venue = { id: 'v4', name: 'Club', rows: [court('o'), court('i', { indoor: true })] };
    expect(venueSeasonLine(indoor)).toBe('Outdoor open now, indoor open now');
    expect(monthDayLabel(1118)).toBe('Nov 18');
  });
});

describe('which row a check-in records', () => {
  it("Home's hint takes the open row of the nearest venue", () => {
    const index = indexVenues([winter]);
    expect(pickInRange([near(outdoorW, 3), near(bubbleW, 9)], index)?.id).toBe('bubble');
    expect(pickInRange([near(outdoorS, 3), near(bubbleS, 9)], indexVenues([summer]))?.id).toBe('outdoor');
    // Another venue that is open never wins over the one you are at.
    const openNextDoor = near(court('next'), 120);
    expect(pickInRange([near(court('here', { inSeason: false }), 10), openNextDoor], index)?.id).toBe('here');
    expect(pickInRange([], index)).toBeNull();
  });
  it('the check-in screen expects the open sibling of a closed tapped row, and says so', () => {
    expect(expectedCheckinRow(outdoorW, winter).id).toBe('bubble');
    expect(expectedCheckinRow(bubbleW, winter).id).toBe('bubble');
    expect(expectedCheckinRow(bubbleS, summer).id).toBe('outdoor');
    expect(expectedCheckinRow(outdoorW, null).id).toBe('outdoor');
    expect(checkinSwapNotice(outdoorW, bubbleW, winter)).toBe(
      'McCarren Park is closed until Apr 7. This check-in records McCarren Tennis Center, open now.',
    );
    expect(checkinSwapNotice(bubbleS, outdoorS, summer)).toBe(
      'McCarren Tennis Center is closed until Oct 15. This check-in records McCarren Park, open now.',
    );
    expect(checkinSwapNotice(bubbleW, bubbleW, winter)).toBeNull();
  });
  it('the result says when the server recorded another court', () => {
    const r = { court: { name: 'McCarren Tennis Center' }, hint_court_id: 'outdoor', hint_used: false };
    expect(recordedElsewhereLine({ ...r, hint_court_name: 'McCarren Park' }, null)).toBe(
      'Recorded at McCarren Tennis Center, not McCarren Park.',
    );
    expect(recordedElsewhereLine({ ...r, hint_court_name: null }, 'Central Park')).toBe(
      'Recorded at McCarren Tennis Center, not Central Park.',
    );
    expect(recordedElsewhereLine({ ...r, hint_used: true }, 'McCarren Park')).toBeNull();
    expect(recordedElsewhereLine({ court: { name: 'X' } }, null)).toBeNull();
  });
});

describe('court_venues rows', () => {
  it('group into venues and drop hidden rows (Rule 1)', () => {
    const row = (id: string, over: Partial<CourtVenueRow> = {}): CourtVenueRow => ({
      id,
      name: id,
      latitude: 40.72,
      longitude: -73.95,
      court_count: 2,
      surfaces: ['hard'],
      indoor: false,
      lit: false,
      access: 'permit',
      status: 'open',
      review_status: 'approved',
      in_season: true,
      borough: null,
      booking_url: null,
      source_name: 't',
      source_url: null,
      source_license: 'test',
      venue_id: 'v1',
      venue_name: 'Venue',
      season_open_md: 407,
      season_close_md: 1118,
      ...over,
    });
    const venues = venuesFromRows([row('a'), row('b', { access: 'private' }), row('c', { venue_id: 'v2' })]);
    expect(venues.map((v) => [v.id, v.rows.map((r) => r.id)])).toEqual([
      ['v1', ['a']],
      ['v2', ['c']],
    ]);
    expect(venues[0].rows[0].seasonOpenMd).toBe(407);
  });
});

describe('Stadium counts a venue once', () => {
  const k = (over: Partial<MyCheckin>): MyCheckin => ({
    id: 'k',
    courtId: 'outdoor',
    courtName: 'McCarren Park',
    venueId: 'v1',
    venueName: 'McCarren Tennis Center',
    surfaces: ['hard'],
    borough: 'Brooklyn',
    playedOn: '2026-07-12',
    checkedInAt: new Date(2026, 6, 12, 15),
    status: 'verified',
    hidden: false,
    ...over,
  });
  it('the outdoor courts in July and the bubble in January are one court played', () => {
    const s = buildStadium([
      k({ id: '1' }),
      k({ id: '2', courtId: 'bubble', courtName: 'McCarren Tennis Center', surfaces: ['clay'], playedOn: '2027-01-12' }),
      k({ id: '3', courtId: 'lone', courtName: 'Lone courts', venueId: null, venueName: null }),
    ]);
    expect(s.courts).toBe(2);
    expect(s.favorites.map((f) => [f.courtName, f.times, f.surfaces])).toEqual([
      ['McCarren Tennis Center', 2, ['hard', 'clay']],
      ['Lone courts', 1, ['hard']],
    ]);
    expect(s.surfaces).toEqual(['hard', 'clay']);
  });
  it('reads the venue from the check-in row', () => {
    const r = rowToCheckin({
      id: 'k',
      court_id: 'outdoor',
      played_on: '2026-12-01',
      checked_in_at: '2026-12-01T15:00:00Z',
      status: 'verified',
      hide_from_activity: false,
      courts: { name: 'McCarren Park', surfaces: ['hard'], borough: 'Brooklyn', venue_id: 'v1', venues: { name: 'McCarren Tennis Center' } },
    });
    expect([r.venueId, r.venueName]).toEqual(['v1', 'McCarren Tennis Center']);
  });
});
