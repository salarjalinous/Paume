import { pointsLine, rejectCopy, statusLine } from '@/lib/checkin/copy';
import { buildStadium, rowToCheckin, type MyCheckin } from '@/lib/checkin/mine';
import { checkinSubtitle, stadiumLine, surfacesLine } from '@/lib/checkin/describe';
import { FIX_MAX_AGE_MS, freshFix } from '@/lib/checkin/fix';
import { formatStamp, formatStampDate } from '@/lib/checkin/stamp';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

describe('the lusi hic stamp', () => {
  it('reads name, date, court', () => {
    expect(formatStamp('salar', '2027-01-14', 'Central Park Tennis Center')).toBe(
      'salar lusi hic, 14 Jan 2027, Central Park Tennis Center',
    );
  });
  it('parses the calendar date without shifting time zones', () => {
    expect(formatStampDate('2027-01-01')).toBe('1 Jan 2027');
    expect(formatStampDate('nonsense')).toBe('nonsense');
  });
});

describe('fresh fix', () => {
  const now = 1_000_000;
  it('accepts a fix up to 30 s old', () => {
    expect(freshFix({ timestamp: now - FIX_MAX_AGE_MS }, now)).not.toBeNull();
    expect(freshFix({ timestamp: now - FIX_MAX_AGE_MS - 1 }, now)).toBeNull();
  });
  it('refuses a fix from the future and missing fixes', () => {
    expect(freshFix({ timestamp: now + 10_000 }, now)).toBeNull();
    expect(freshFix(null, now)).toBeNull();
    expect(freshFix({ timestamp: Number.NaN }, now)).toBeNull();
  });
});

describe('result copy', () => {
  it('explains a rejection by its first known reason', () => {
    expect(rejectCopy(['low_accuracy', 'not_at_court']).title).toMatch(/couldn't place you at a court/);
    expect(rejectCopy(['mock_location']).title).toMatch(/simulated/);
    expect(rejectCopy(['whatever']).title).toBe("That didn't count");
  });
  it('says pending plainly and repeat check-ins once', () => {
    expect(statusLine('pending', false)).toMatch(/confirm/);
    expect(statusLine('verified', true)).toMatch(/Already on your record/);
    expect(statusLine('verified', false)).toBe('');
  });
  const base = { status: 'verified' as const, points: 10, new_court: false, scores_points: true, repeat: false };
  it('shows points, a new-court bonus, and no points at courts that do not score (Rule 4)', () => {
    expect(pointsLine(base)).toBe('+10 points');
    expect(pointsLine({ ...base, points: 35, new_court: true })).toBe('+35 points, a new court for you');
    expect(pointsLine({ ...base, points: 0, scores_points: false })).toBe('On your record. This court earns no points right now.');
    expect(pointsLine({ ...base, points: 0 })).toBe('On your record. No points this time; your stamp and streak still count.');
    expect(pointsLine({ ...base, status: 'pending' })).toBe('');
    expect(pointsLine({ ...base, repeat: true })).toBe('');
  });

  it('says why a verified check-in earned no points, from the server reason', () => {
    expect(pointsLine({ ...base, points: 0, points_reason: 'outside_hours' })).toMatch(/opening hours/);
    expect(pointsLine({ ...base, points: 0, points_reason: 'points_cooldown' })).toMatch(/once every 12 hours/);
    expect(pointsLine({ ...base, points: 0, points_reason: 'daily_court_cap' })).toMatch(/2 courts a day/);
    expect(pointsLine({ ...base, points: 0, points_reason: 'review_mode' })).toMatch(/App Review accounts earn no points/);
    expect(rejectCopy(['review_court_unavailable']).title).toBe('This court is closed right now');
    // Unknown or absent reasons keep the old line; points always win over a stale reason.
    expect(pointsLine({ ...base, points: 0, points_reason: 'something_new' })).toMatch(/No points this time/);
    expect(pointsLine({ ...base, points: 10, points_reason: 'outside_hours' })).toBe('+10 points');
    expect(pointsLine({ ...base, points: 0, scores_points: false, points_reason: 'court_not_scoring' })).toMatch(/earns no points/);
  });

  it('says why a check-in is pending when the server holds it for travel', () => {
    expect(statusLine('pending', false, ['inside_geofence', 'fast_travel'])).toMatch(/far away/);
    expect(statusLine('pending', false, ['unattested'])).toMatch(/we'll check it/);
    expect(statusLine('verified', false, ['fast_travel'])).toBe('');
  });
});

const c = (over: Partial<MyCheckin>): MyCheckin => ({
  id: 'k',
  courtId: 'c1',
  courtName: 'McCarren Park tennis courts',
  surfaces: ['hard'],
  borough: 'Brooklyn',
  playedOn: '2026-12-12',
  checkedInAt: new Date(2026, 11, 12, 15),
  status: 'verified',
  hidden: false,
  ...over,
});

describe('Stadium', () => {
  it('counts verified courts, boroughs, and surface families, most played first', () => {
    const s = buildStadium([
      c({ id: '1' }),
      c({ id: '2' }),
      c({ id: '3', courtId: 'c2', courtName: 'Central Park Tennis Center', surfaces: ['green_clay'], borough: 'Manhattan' }),
      c({ id: '4', courtId: 'c3', courtName: 'Pending court', surfaces: ['grass'], status: 'pending' }),
      c({ id: '5', courtId: null }),
    ]);
    expect(s.courts).toBe(2);
    expect(s.boroughs).toEqual(['Brooklyn', 'Manhattan']);
    expect(s.surfaces).toEqual(['hard', 'clay']);
    expect(s.favorites.map((f) => [f.courtName, f.times])).toEqual([
      ['McCarren Park tennis courts', 2],
      ['Central Park Tennis Center', 1],
    ]);
    expect(stadiumLine(s)).toBe('2 courts in 2 boroughs');
  });
  it('names the surfaces still to play', () => {
    expect(surfacesLine([])).toMatch(/No surfaces yet/);
    expect(surfacesLine(['hard'])).toBe('Hard. Clay, grass and carpet still to play.');
    expect(surfacesLine(['hard', 'clay', 'grass'])).toBe('Hard, Clay, Grass. Carpet still to play.');
    expect(surfacesLine(['hard', 'clay', 'grass', 'carpet'])).toMatch(/Every surface played/);
  });
  it('keeps a check-in on the record after its court leaves the catalog', () => {
    const r = rowToCheckin({
      id: 'k',
      court_id: null,
      played_on: '2026-12-01',
      checked_in_at: '2026-12-01T15:00:00Z',
      status: 'verified',
      hide_from_activity: true,
      courts: null,
    });
    expect(r.courtName).toBe('A court no longer listed');
    expect(checkinSubtitle(r)).toBe('1 Dec 2026 · Hidden from friends');
  });
});
