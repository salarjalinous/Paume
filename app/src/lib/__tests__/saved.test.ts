import { courtsToGeoJSON, mapPins, pinIdFor } from '@/lib/courts/geojson';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { cleanNote, isSaved, NOTE_MAX, noteFor, savedList, toggled, type SavedCourt } from '@/lib/saved/saved';
import { indexVenues, type Venue, type VenueRow } from '@/lib/venues/venues';

const saved = (courtId: string, kind: SavedCourt['kind'], extra: Partial<SavedCourt> = {}): SavedCourt => ({
  courtId,
  kind,
  note: null,
  createdAt: '2026-12-10T10:00:00Z',
  venueId: null,
  ...extra,
});

describe('saved courts', () => {
  it('cleans notes to 140 characters, null when empty', () => {
    expect(cleanNote('  bring  balls ')).toBe('bring balls');
    expect(cleanNote('   ')).toBeNull();
    expect(cleanNote(null)).toBeNull();
    expect(cleanNote('a'.repeat(200))).toHaveLength(NOTE_MAX);
  });

  it('a saved row of a venue reads as the whole venue saved', () => {
    const rows = [saved('bubble', 'want_to_play', { venueId: 'v1' })];
    expect(isSaved(rows, 'bubble', 'want_to_play')).toBe(true);
    expect(isSaved(rows, 'outdoor', 'want_to_play', 'v1')).toBe(true);
    expect(isSaved(rows, 'outdoor', 'want_to_play')).toBe(false);
    expect(isSaved(rows, 'outdoor', 'favorite', 'v1')).toBe(false);
  });

  it('toggles on with the court note, and off for every row of the venue', () => {
    const rows = [saved('bubble', 'favorite', { venueId: 'v1', note: 'Bring a can' })];
    const on = toggled(rows, 'outdoor', 'want_to_play', 'v1', new Date('2026-12-16T10:00:00Z'));
    expect(on).toHaveLength(2);
    expect(on[1]).toEqual({
      courtId: 'outdoor',
      kind: 'want_to_play',
      note: 'Bring a can',
      createdAt: '2026-12-16T10:00:00.000Z',
      venueId: 'v1',
    });
    const twin = [...on, saved('bubble', 'want_to_play', { venueId: 'v1' })];
    const off = toggled(twin, 'outdoor', 'want_to_play', 'v1');
    expect(off).toEqual(rows);
  });

  it('lists newest first, one entry per venue', () => {
    const rows = [
      saved('a', 'want_to_play', { createdAt: '2026-12-01T00:00:00Z' }),
      saved('bubble', 'want_to_play', { venueId: 'v1', createdAt: '2026-12-05T00:00:00Z' }),
      saved('outdoor', 'want_to_play', { venueId: 'v1', createdAt: '2026-12-03T00:00:00Z' }),
      saved('c', 'favorite', { createdAt: '2026-12-09T00:00:00Z' }),
    ];
    expect(savedList(rows, 'want_to_play').map((s) => s.courtId)).toEqual(['bubble', 'a']);
    expect(savedList(rows, 'favorite').map((s) => s.courtId)).toEqual(['c']);
  });

  it('reads the newest note on either list', () => {
    const rows = [
      saved('a', 'want_to_play', { note: 'old', createdAt: '2026-12-01T00:00:00Z' }),
      saved('a', 'favorite', { note: 'new', createdAt: '2026-12-02T00:00:00Z' }),
    ];
    expect(noteFor(rows, 'a')).toBe('new');
    expect(noteFor(rows, 'b')).toBeNull();
  });
});

const court = (id: string, extra: Partial<NearbyCourt> = {}): NearbyCourt => ({
  id,
  name: id,
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 7,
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
  distanceM: 0,
  ...extra,
});

describe('map pins', () => {
  // McCarren Park (outdoor, out of season) and the bubble over it: one venue.
  const outdoor = court('outdoor', { inSeason: false, surfaces: ['hard'] });
  const bubble = court('bubble', {
    indoor: true,
    courtCount: 6,
    surfaces: ['clay'],
    location: { latitude: 40.72003, longitude: -73.95 },
  });
  const lone = court('lone', { location: { latitude: 40.73, longitude: -73.95 } });
  const row = (c: NearbyCourt): VenueRow => ({ ...c, seasonOpenMd: null, seasonCloseMd: null });
  const venue: Venue = { id: 'v1', name: 'McCarren', rows: [row(outdoor), row(bubble)] };
  const venues = indexVenues([venue]);

  it('draws one pin per venue, looking like the row open today', () => {
    const fc = courtsToGeoJSON([outdoor, bubble, lone], venues);
    expect(fc.features.map((f) => f.id)).toEqual(['bubble', 'lone']);
    expect(fc.features[0].properties).toEqual({ id: 'bubble', surface: 'clay', count: 13, scores: true, venue: 'v1' });
    expect(fc.features[1].properties).toEqual({ id: 'lone', surface: 'hard', count: 7, scores: true, venue: null });
    expect(fc.features[0].geometry.coordinates).toEqual([-73.95, 40.72003]);
  });

  it('without venues every row keeps its pin', () => {
    expect(courtsToGeoJSON([outdoor, bubble, lone]).features).toHaveLength(3);
    expect(mapPins([outdoor, bubble, lone]).map((c) => c.id)).toEqual(['outdoor', 'bubble', 'lone']);
  });

  it('a row of a venue selects its venue pin', () => {
    const pins = mapPins([outdoor, bubble, lone], venues);
    expect(pinIdFor('outdoor', pins, venues)).toBe('bubble');
    expect(pinIdFor('bubble', pins, venues)).toBe('bubble');
    expect(pinIdFor('lone', pins, venues)).toBe('lone');
    expect(pinIdFor('elsewhere', pins, venues)).toBeNull();
    expect(pinIdFor(null, pins, venues)).toBeNull();
  });
});
