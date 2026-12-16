import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import entrancesFile from '../../../assets/data/parks-entrances.json';
import { bandFromBirthYear, birthYearProblem } from '@/lib/age/declared-range';
import {
  NEW_COURT_BONUS,
  POINTS_PER_COURT_DAY,
  POINTS_RULES,
  SCORING_COURTS_PER_DAY,
} from '@/lib/checkin/points';
import { accessHeadline, accessLinks, bookingLinkLabel, toCourtAccess } from '@/lib/courts/access';
import { sourceCredit } from '@/lib/courts/describe';
import { directionsUrl, entranceFor } from '@/lib/courts/entrances';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { sunsetBrief } from '@/lib/home/briefs';
import { homeCourtList, homeTier } from '@/lib/home/courts';
import { questionLine } from '@/lib/ranking/progress';

const court = (id: string, distanceM: number, extra: Partial<NearbyCourt> = {}): NearbyCourt => ({
  id,
  name: `Court ${id}`,
  location: { latitude: 40.74, longitude: -73.99 },
  courtCount: 6,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'public',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Manhattan',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  distanceM,
  ...extra,
});

describe('how points work', () => {
  it('states the same numbers the server awards', () => {
    // The server alone awards points; this guards the explainer against drifting from it.
    const migration = (f: string) => readFileSync(join(__dirname, '../../../../supabase/migrations', f), 'utf8');
    // The latest award_checkin_points: venue-aware since ratings v2 (a venue counts once).
    const sql = migration('20261225000000_ratings_v2.sql');
    expect(sql).toMatch(new RegExp(`'played', ${POINTS_PER_COURT_DAY}\\)`));
    expect(sql).toMatch(new RegExp(`'new_court', ${NEW_COURT_BONUS}\\)`));
    expect(sql).toMatch(new RegExp(`v_venues_today >= ${SCORING_COURTS_PER_DAY} then`));
    expect(sql).toMatch(/interval '12 hours'/);
    // No points at private, closed or out-of-season courts (Rule 4).
    expect(migration('20261214000000_courts_catalog.sql')).toMatch(
      /court_scores_points[\s\S]*c\.status = 'open'[\s\S]*court_in_season/,
    );
  });

  it('explains the daily points, the new-court bonus, the 2-court cap and courts that earn none', () => {
    const text = POINTS_RULES.map((r) => `${r.title}. ${r.body}`).join('\n');
    expect(text).toMatch(/10 points a day at each court/);
    expect(text).toMatch(/\+25 for a court new to you/);
    expect(text).toMatch(/a new court earns 35 points/);
    expect(text).toMatch(/the bubble over them count as one court/);
    expect(text).toMatch(/Only 2 courts earn points on the same day/);
    expect(text).toMatch(/private, closed, or out of season earn no points/);
    expect(text).not.toMatch(/\u2014/);
  });
});

describe('who can play', () => {
  const sportime = toCourtAccess({
    court_prices: [
      { position: 0, kind: 'court_time', label: 'Associates (non-members)', amount_cents: 8200, max_cents: 12500, unit: 'hour', source_url: 'https://sportimeny.com/rates.pdf', checked_on: '2026-12-15' },
      { position: 1, kind: 'court_time', label: 'Members', amount_cents: 4900, unit: 'hour', source_url: 'https://sportimeny.com/rates.pdf', checked_on: '2026-12-15' },
    ],
  })!;
  const club = toCourtAccess({
    website_url: 'https://club.example.org',
    court_prices: [
      { position: 0, kind: 'court_time', label: 'Members, prime time', amount_cents: 6000, unit: 'hour', source_url: 'https://club.example.org/rates', checked_on: '2026-12-15' },
    ],
  })!;

  it('a members club says "Membership", never "Book a court"', () => {
    expect(bookingLinkLabel({ access: 'members' }, club.prices)).toBe('Membership');
    expect(accessLinks({ access: 'members', bookingUrl: 'https://club.example.org/membership' }, club)).toEqual([
      { label: 'Membership', url: 'https://club.example.org/membership' },
      { label: 'Venue website', url: 'https://club.example.org' },
    ]);
    expect(bookingLinkLabel({ access: 'pay_and_play' })).toBe('Book a court');
    expect(bookingLinkLabel({})).toBe('Book a court');
  });

  it('a members club that sells non-members court time says so in the headline and the link', () => {
    expect(accessHeadline({ access: 'members' }, 'SPORTIME', sportime.prices)).toBe(
      'Members first. Non-members can book some court time',
    );
    expect(bookingLinkLabel({ access: 'members' }, sportime.prices)).toBe('Book a court');
    expect(accessHeadline({ access: 'members' }, null, club.prices)).toBe('Members and their guests');
  });

  it('names data sources in words, never as a raw id', () => {
    const base = { sourceLicense: 'NYC Open Data terms of use' };
    expect(sourceCredit({ ...base, sourceName: 'nyc_parks' })).toBe('Court data from NYC Parks');
    expect(sourceCredit({ ...base, sourceName: 'paume_curated' })).toBe('Court details checked by Paume');
    expect(sourceCredit({ sourceName: 'paume_curated', sourceLicense: 'ODbL-1.0' })).toBe(
      '© OpenStreetMap contributors, ODbL',
    );
  });
});

describe('Home order', () => {
  it('puts members clubs after every open court anyone can use, and closed courts last', () => {
    const courts = [
      court('club-near', 100, { access: 'members', indoor: true }),
      court('club-far', 900, { access: 'members', indoor: true }),
      court('pay', 2500, { access: 'pay_and_play', indoor: true }),
      court('osm', 3000, { status: 'unknown' }),
      court('parks', 50, { access: 'permit', inSeason: false }),
    ];
    expect(homeCourtList(courts, 5).courts.map((c) => c.id)).toEqual(['pay', 'osm', 'club-near', 'club-far', 'parks']);
    // With four slots, the nearer members club no longer pushes a public court off Home.
    expect(homeCourtList(courts, 2).courts.map((c) => c.id)).toEqual(['pay', 'osm']);
    expect(homeTier(court('x', 0, { access: 'members', status: 'closed' }))).toBe(4);
  });
});

describe('park entrances', () => {
  const at = (name: string, latitude: number, longitude = -73.97) => ({ name, location: { latitude, longitude } });

  it('covers the big multi-entrance parks with a first-party source and no em dashes', () => {
    const ids = entrancesFile.entrances.map((e) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'central-park-tennis-center',
        'riverside-park-96th',
        'riverside-park-119th',
        'mccarren-park',
        'prospect-park-parade-ground',
        'randalls-island',
        'flushing-meadows-ntc',
      ]),
    );
    for (const e of entrancesFile.entrances) {
      expect(e.source_url).toMatch(/^https:\/\//);
      expect(e.source_url).not.toMatch(/google/);
      expect(JSON.stringify(e)).not.toMatch(/\u2014/);
    }
  });

  it('matches each park, splits Riverside by its two court sites, and leaves other courts alone', () => {
    expect(entranceFor(at('Central Park', 40.7925))?.id).toBe('central-park-tennis-center');
    expect(entranceFor(at('Riverside Park, courts 1 of 2', 40.7968))?.id).toBe('riverside-park-96th');
    expect(entranceFor(at('Riverside Park, courts 2 of 2', 40.8118))?.id).toBe('riverside-park-119th');
    expect(entranceFor(at('McCarren Park', 40.7217))?.id).toBe('mccarren-park');
    expect(entranceFor(at('McCarren Tennis Center', 40.7217))?.id).toBe('mccarren-park');
    expect(entranceFor(at('Prospect Park Tennis Center', 40.6512))?.id).toBe('prospect-park-parade-ground');
    expect(entranceFor(at("SPORTIME Randall's Island", 40.793))?.id).toBe('randalls-island');
    expect(entranceFor(at('USTA Billie Jean King National Tennis Center', 40.7496))?.id).toBe('flushing-meadows-ntc');
    expect(entranceFor(at('Grand Central Parkway Extension', 40.73))).toBeNull();
    expect(entranceFor(at('Riverside Park South', 40.78))).toBeNull();
    expect(entranceFor(at('Fort Greene Park', 40.69))).toBeNull();
  });

  it('routes Directions to the entrance when there is one, else to the court pin', () => {
    const cp = at('Central Park', 40.7925);
    expect(directionsUrl(cp, entranceFor(cp))).toBe(
      'https://maps.apple.com/?daddr=Central%20Park%20West%20%26%20W%2096th%20St%2C%20New%20York%2C%20NY%2010025',
    );
    const ppt = at('Prospect Park Tennis Center', 40.65124, -73.970252);
    expect(directionsUrl(ppt, entranceFor(ppt))).toBe('https://maps.apple.com/?daddr=40.65124,-73.970252');
    expect(directionsUrl(ppt, null)).toBe('https://maps.apple.com/?daddr=40.65124,-73.970252');
  });
});

describe('small copy fixes', () => {
  it('never says "Question 1 of about 1" or a count already passed', () => {
    expect(questionLine(0, 1)).toBe('One quick question');
    expect(questionLine(0, 0)).toBe('One quick question');
    expect(questionLine(0, 3)).toBe('Question 1 of about 3');
    expect(questionLine(2, 2)).toBe('Question 3');
  });

  it('tells a future birth year apart from a typo', () => {
    const now = new Date(2026, 11, 16);
    expect(bandFromBirthYear(2031, now, null)).toBeNull();
    expect(birthYearProblem('2031', now)).toBe('2031 has not happened yet. Enter the year you were born.');
    expect(birthYearProblem('19', now)).toBe('Enter the four-digit year you were born, like 1990.');
    expect(birthYearProblem('1850', now)).toBe('Enter the year you were born, between 1906 and 2026.');
  });

  it('after midnight, says how long it stays dark, not the sunset hours away', () => {
    const at = { latitude: 40.7359, longitude: -73.9911 };
    const listed = [court('lit', 100, { lit: true })];
    // 00:05 in New York on December 16.
    expect(sunsetBrief(at, listed, new Date('2026-12-16T05:05:00Z'))).toMatch(/^Dark until \d{1,2}:\d{2} [ap]m\. 1 open court above has lights$/);
  });
});
