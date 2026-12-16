import type { Court } from '@/lib/courts/types';
import type { GuideCourt } from '@/lib/guides/guides';
import {
  checkedLine,
  editorialGuide,
  isEditorialGuideId,
  PERMIT_GUIDE,
  PERMIT_GUIDE_CHECKED_ON,
  RESERVATION_SITES,
} from '@/lib/guides/permits';
import { notificationHref } from '@/lib/notifications/routes';
import { DEFAULT_PREFS, KIND_GROUPS, PLANNING_KINDS } from '@/lib/notifications/kinds';
import { expiryChoices, isAcceptableExpiry, permitStatus } from '@/lib/permits/permits';
import { bubbleSeasonRows, savedSeasonRows } from '@/lib/seasons/calendar';
import {
  currentOrNextSeason,
  firstSaturdayOfApril,
  fromIso,
  parksSeason,
  parksSeasonLine,
  sundayBeforeThanksgiving,
  toIso,
  ymdLabel,
} from '@/lib/seasons/parks';

// Season calendar, permit wallet and the permit guide (docs/specs/seasons-permits.md).

/** Noon in New York on a date (EST offset; fine for these checks away from midnight). */
const ny = (iso: string) => new Date(`${iso}T17:00:00Z`);

describe('NYC Parks season rule', () => {
  it('runs from the first Saturday in April to the Sunday before Thanksgiving', () => {
    expect(toIso(firstSaturdayOfApril(2025))).toBe('2025-04-05');
    expect(toIso(firstSaturdayOfApril(2026))).toBe('2026-04-04');
    expect(toIso(firstSaturdayOfApril(2027))).toBe('2027-04-03');
    expect(toIso(firstSaturdayOfApril(2028))).toBe('2028-04-01');
    // Thanksgiving: Nov 27 2025, Nov 26 2026, Nov 25 2027, Nov 23 2028.
    expect(toIso(sundayBeforeThanksgiving(2025))).toBe('2025-11-23');
    expect(toIso(sundayBeforeThanksgiving(2026))).toBe('2026-11-22');
    expect(toIso(sundayBeforeThanksgiving(2027))).toBe('2027-11-21');
    expect(toIso(sundayBeforeThanksgiving(2028))).toBe('2028-11-19');
  });

  it('always contains the catalog window of Apr 7 to Nov 18', () => {
    for (let y = 2025; y <= 2040; y++) {
      const s = parksSeason(y);
      expect(s.start.m * 100 + s.start.d).toBeLessThanOrEqual(407);
      expect(s.end.m * 100 + s.end.d).toBeGreaterThanOrEqual(1118);
    }
  });

  it('names the season under way or the next one', () => {
    expect(currentOrNextSeason(ny('2026-12-16'))).toMatchObject({ open: false, start: { y: 2027, m: 4, d: 3 } });
    expect(currentOrNextSeason(ny('2027-06-01'))).toMatchObject({ open: true, end: { y: 2027, m: 11, d: 21 } });
    expect(currentOrNextSeason(ny('2027-02-01'))).toMatchObject({ open: false, start: { y: 2027 } });
    expect(parksSeasonLine(ny('2026-12-16'))).toBe('Closed for the winter. The 2027 season runs Apr 3 to Nov 21, 2027.');
    expect(parksSeasonLine(ny('2027-05-10'))).toBe('In season now: Apr 3 to Nov 21, 2027. Every player needs a permit.');
  });

  it('formats and parses dates', () => {
    expect(ymdLabel({ y: 2027, m: 11, d: 21 }, { weekday: true })).toBe('Sun, Nov 21, 2027');
    expect(fromIso('2027-02-30')).toBeNull();
    expect(fromIso('nope')).toBeNull();
    expect(fromIso('2027-11-21')).toEqual({ y: 2027, m: 11, d: 21 });
  });
});

describe('permit wallet', () => {
  it('offers the end of this season and the next', () => {
    expect(expiryChoices(ny('2026-12-16'))).toEqual([
      { id: '2027-11-21', label: '2027 season, ends Nov 21' },
      { id: '2028-11-19', label: '2028 season, ends Nov 19' },
    ]);
    expect(expiryChoices(ny('2027-11-21'))[0].id).toBe('2027-11-21');
    expect(expiryChoices(ny('2027-11-22'))[0].id).toBe('2028-11-19');
  });

  it('says when it runs out and when the one reminder comes', () => {
    const now = ny('2027-06-01');
    expect(permitStatus({ expiresOn: '2027-11-21', remindedFor: null }, now)).toEqual({
      headline: 'Your season permit runs out Sun, Nov 21, 2027.',
      reminder: 'One reminder on Sun, Nov 14, after 9 AM.',
    });
    expect(permitStatus({ expiresOn: '2027-11-21', remindedFor: null }, ny('2027-11-18')).reminder).toBe(
      'One reminder the next morning after 9 AM.',
    );
    expect(permitStatus({ expiresOn: '2027-11-21', remindedFor: '2027-11-21' }, ny('2027-11-18')).reminder).toBe(
      'We sent your reminder.',
    );
    expect(permitStatus({ expiresOn: '2027-11-21', remindedFor: null }, ny('2027-11-21')).headline).toBe(
      'Your season permit runs out today.',
    );
    expect(permitStatus({ expiresOn: '2027-11-21', remindedFor: null }, ny('2027-12-01'))).toEqual({
      headline: 'Your season permit ran out Sun, Nov 21, 2027.',
      reminder: null,
    });
  });

  it('accepts what the server accepts', () => {
    const now = ny('2026-12-16');
    expect(isAcceptableExpiry('2027-11-21', now)).toBe(true);
    expect(isAcceptableExpiry('2028-11-19', now)).toBe(true);
    expect(isAcceptableExpiry('2029-01-01', now)).toBe(false);
    expect(isAcceptableExpiry('2026-10-01', now)).toBe(false);
    expect(isAcceptableExpiry('2027-13-01', now)).toBe(false);
  });
});

const court = (over: Partial<Court>): Court => ({
  id: 'c',
  name: 'Court',
  location: { latitude: 40.7, longitude: -73.9 },
  courtCount: 4,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  seasonOpenMd: null,
  seasonCloseMd: null,
  hours: null,
  borough: 'Queens',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'public',
  ...over,
});

describe('season calendar', () => {
  it('lists saved courts open first, with their open line, never private ones', () => {
    const rows = savedSeasonRows(
      [
        court({ id: 'a', name: 'Astoria Park', inSeason: false, seasonOpenMd: 407, seasonCloseMd: 1118 }),
        court({ id: 'b', name: 'Bubble Hall', indoor: true }),
        court({ id: 'p', name: 'Members Only', access: 'private' }),
      ],
      ny('2026-12-16'),
    );
    expect(rows.map((r) => r.courtId)).toEqual(['b', 'a']);
    expect(rows[0]).toMatchObject({ open: true, line: 'Open today, year round' });
    expect(rows[1]).toMatchObject({ open: false, line: 'Closed for the season, reopens Apr 7' });
  });

  const bubble = (over: Partial<GuideCourt>): GuideCourt => ({
    id: 'x',
    name: 'Bubble',
    courtCount: 4,
    surfaces: ['hard'],
    indoor: true,
    lit: true,
    access: 'pay_and_play',
    status: 'open',
    reviewStatus: 'approved',
    borough: 'Brooklyn',
    sourceName: 'curated',
    sourceLicense: 'curated',
    seasonOpenMd: 1001,
    seasonCloseMd: 430,
    venueId: null,
    venueName: null,
    hours: null,
    prices: [],
    ...over,
  });

  it('lists bubbles one per venue with their dates, up ones first', () => {
    const rows = bubbleSeasonRows(
      [
        bubble({ id: 'm1', venueId: 'v', venueName: 'McCarren', seasonOpenMd: 1015 }),
        bubble({ id: 'm2', venueId: 'v', venueName: 'McCarren', seasonOpenMd: 1015 }),
        bubble({ id: 'l', name: 'Late Dome', seasonOpenMd: 1220, seasonCloseMd: 331 }),
        bubble({ id: 'c', name: 'Closed Dome', status: 'closed' }),
        bubble({ id: 'i', name: 'Indoor year round', seasonOpenMd: null, seasonCloseMd: null }),
        bubble({ id: 'p', name: 'Private Dome', access: 'private' }),
      ],
      ny('2026-12-16'),
    );
    expect(rows.map((r) => [r.name, r.dates, r.state])).toEqual([
      ['McCarren', 'Up Oct 15 to Apr 30', 'Up now'],
      ['Closed Dome', 'Up Oct 1 to Apr 30', 'Closed'],
      ['Late Dome', 'Up Dec 20 to Mar 31', 'Goes up Dec 20'],
    ]);
  });
});

describe('How NYC permits work', () => {
  const text = [PERMIT_GUIDE.title, PERMIT_GUIDE.intro, PERMIT_GUIDE.blurb, ...PERMIT_GUIDE.sections.flatMap((s) => [
    s.title,
    ...s.paragraphs,
    ...(s.rows ?? []).flatMap((r) => [r.label, r.value]),
  ])].join('\n');

  it('is an editorial guide with dated NYC Parks sources', () => {
    expect(isEditorialGuideId('permits')).toBe(true);
    expect(isEditorialGuideId('bubbles')).toBe(false);
    expect(editorialGuide('permits')).toBe(PERMIT_GUIDE);
    expect(PERMIT_GUIDE_CHECKED_ON).toBe('2026-12-16');
    expect(checkedLine(PERMIT_GUIDE)).toBe(
      'Checked Dec 16, 2026 on the NYC Parks pages below. Prices are set by NYC Parks and can change.',
    );
    expect(PERMIT_GUIDE.sources.length).toBeGreaterThanOrEqual(3);
    for (const s of PERMIT_GUIDE.sources) expect(s.url).toMatch(/^https:\/\/www\.nycgovparks\.org\//);
  });

  it('states the verified prices, season and places to buy', () => {
    expect(text).toContain('$100, or $90 with IDNYC');
    expect(text).toContain('Seniors 62 and up');
    expect(text).toContain('$20');
    expect(text).toContain('$10');
    expect(text).toContain('$15 for one hour');
    expect(text).toContain('first Saturday in April to the Sunday before Thanksgiving');
    expect(text).toContain('867 Broadway');
    expect(text).toContain('830 Fifth Avenue');
    expect(RESERVATION_SITES).toHaveLength(10);
  });

  it('names the 2027 dates the rule gives', () => {
    const s = parksSeason(2027);
    expect(text).toContain(`April ${s.start.d} to November ${s.end.d}`);
  });

  it('follows the house copy rules', () => {
    expect(text).not.toMatch(/\u2014|\u2013/);
    expect(text).not.toMatch(/\b(amazing|best|perfect|incredible|ultimate)\b/i);
    for (const s of PERMIT_GUIDE.sections) expect(s.title).not.toMatch(/\.$/);
    // The wallet keeps a date only.
    expect(text).toMatch(/never the permit number or a photo/);
  });
});

describe('planning notifications in the app', () => {
  it('has a switch for each planning kind, on by default', () => {
    const listed = KIND_GROUPS.flatMap((g) => g.kinds.map((k) => k.kind));
    for (const k of PLANNING_KINDS) {
      expect(listed).toContain(k);
      expect(DEFAULT_PREFS[k]).toBe(true);
    }
    expect(DEFAULT_PREFS.weekly_open).toBe(false);
  });

  it('opens the rate sheet, the calendar and the wallet', () => {
    const id = '0b5a3000-0000-4000-8000-000000000001';
    expect(notificationHref({ url: `/rate/${id}` })).toEqual({ pathname: '/rate/[checkinId]', params: { checkinId: id } });
    expect(notificationHref({ url: '/seasons' })).toBe('/seasons');
    expect(notificationHref({ url: '/permit' })).toBe('/permit');
    expect(notificationHref({ url: '/rate/not-a-uuid' })).toBeNull();
    expect(notificationHref({ url: '/permit/../x' })).toBeNull();
  });
});
