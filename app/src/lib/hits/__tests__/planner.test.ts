import fs from 'fs';
import path from 'path';

import {
  dayWarning,
  DURATIONS,
  durationWarning,
  hitLink,
  isHitCode,
  LEVEL_NOTE,
  LEVELS,
  levelLabel,
  minutesLabel,
  NOTE_MAX,
  planDays,
  playedWithLine,
  shareMessage,
  slotsForDay,
  SPOTS,
  spotsLine,
  timeRangeLabel,
  type PlanCourtFacts,
  type PlanDay,
} from '@/lib/hits/planner';
import { nyParts, nyToDate } from '@/lib/hits/time';

// Wednesday Dec 16, 2026, 10:00 am in New York (UTC-5).
const NOW = new Date('2026-12-16T15:00:00Z');
const MIGRATION = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', '..', '..', 'supabase', 'migrations', '20261225300000_hits.sql'),
  'utf8',
);

const parks: PlanCourtFacts = { status: 'open', seasonOpenMd: 407, seasonCloseMd: 1118, hours: null };
const bubble: PlanCourtFacts = {
  status: 'open',
  seasonOpenMd: null,
  seasonCloseMd: null,
  hours: { thu: [['06:00', '23:00']], fri: [['07:15', '09:00']] },
};

describe('New York time', () => {
  it('turns New York wall-clock times into instants across both clock changes', () => {
    expect(nyToDate(2026, 12, 19, 9, 0).toISOString()).toBe('2026-12-19T14:00:00.000Z');
    expect(nyToDate(2027, 3, 14, 7, 0).toISOString()).toBe('2027-03-14T11:00:00.000Z');
    expect(nyToDate(2027, 11, 7, 7, 0).toISOString()).toBe('2027-11-07T12:00:00.000Z');
    expect(nyToDate(2027, 7, 4, 18, 30).toISOString()).toBe('2027-07-04T22:30:00.000Z');
  });

  it('reads the New York date late in the evening, not the UTC one', () => {
    expect(nyParts(new Date('2026-12-17T03:30:00Z'))).toMatchObject({ y: 2026, m: 12, d: 16, h: 22, min: 30, dow: 3 });
  });
});

describe('days', () => {
  it('offers today and the next 13 days', () => {
    const days = planDays(NOW);
    expect(days).toHaveLength(14);
    expect(days.map((d) => d.label).slice(0, 3)).toEqual(['Today', 'Tomorrow', 'Fri Dec 18']);
    expect(days[0].key).toBe('2026-12-16');
    expect(days[13].key).toBe('2026-12-29');
    // Across the new year.
    expect(planDays(new Date('2026-12-30T15:00:00Z'))[3].key).toBe('2027-01-02');
  });

  it('starts from the New York date at 10:30 pm', () => {
    expect(planDays(new Date('2026-12-17T03:30:00Z'))[0].key).toBe('2026-12-16');
  });
});

describe('start times', () => {
  const days = planDays(NOW);
  const thu = days[1];
  const fri = days[2];

  it('runs 7:00 am to 9:00 pm in 30 minute steps when hours are unknown', () => {
    const slots = slotsForDay(thu, null, NOW);
    expect(slots).toHaveLength(29);
    expect(slots[0]).toMatchObject({ minutes: 420, label: '7:00 am' });
    expect(slots[0].startsAt.toISOString()).toBe('2026-12-17T12:00:00.000Z');
    expect(slots[slots.length - 1]).toMatchObject({ minutes: 1260, label: '9:00 pm' });
    expect(slots.every((s, i) => i === 0 || s.minutes - slots[i - 1].minutes === 30)).toBe(true);
  });

  it('skips times in the next 15 minutes today', () => {
    expect(slotsForDay(days[0], null, NOW)[0].label).toBe('10:30 am');
    expect(slotsForDay(days[0], null, new Date('2026-12-17T02:30:00Z'))).toEqual([]);
  });

  it('follows the court hours, leaving an hour before closing', () => {
    const slots = slotsForDay(thu, bubble.hours, NOW);
    expect(slots[0].label).toBe('6:00 am');
    expect(slots[slots.length - 1].label).toBe('10:00 pm');
    expect(slotsForDay(fri, bubble.hours, NOW).map((s) => s.label)).toEqual(['7:30 am', '8:00 am']);
    expect(slotsForDay(days[3], bubble.hours, NOW)).toEqual([]);
  });

  it('labels times the way players say them', () => {
    expect(minutesLabel(0)).toBe('12:00 am');
    expect(minutesLabel(720)).toBe('12:00 pm');
    expect(minutesLabel(1290)).toBe('9:30 pm');
  });
});

describe('warnings', () => {
  const thu = planDays(NOW)[1];

  it('warns when an outdoor court is out of season that day, and says when it reopens', () => {
    expect(dayWarning(parks, thu)).toBe('Out of season that day (reopens Apr 7). Pick an indoor court or another day.');
    const june: PlanDay = { key: '2027-06-10', y: 2027, m: 6, d: 10, dow: 4, label: 'Thu Jun 10' };
    expect(dayWarning(parks, june)).toBeNull();
  });

  it('warns when the court is listed closed or has no hours that day', () => {
    expect(dayWarning({ ...bubble, status: 'closed' }, thu)).toMatch(/listed as closed/);
    const sat = planDays(NOW)[3];
    expect(dayWarning(bubble, sat)).toMatch(/no hours that day/);
    expect(dayWarning(bubble, thu)).toBeNull();
  });

  it('warns when the hit runs past closing', () => {
    const fri = planDays(NOW)[2];
    expect(durationWarning(bubble, fri, 480, 90)).toBe('The venue closes at 9:00 am.');
    expect(durationWarning(bubble, fri, 450, 90)).toBeNull();
    expect(durationWarning(parks, fri, 1260, 120)).toBeNull();
  });
});

describe('share text and links', () => {
  const hit = {
    code: 'Xq7k2mWp9rTa',
    courtName: 'McCarren Tennis Center',
    venueName: 'McCarren Park',
    startsAt: new Date('2026-12-19T14:00:00Z'),
    durationMin: 90,
  };

  it('reads like a message from a friend and carries only the link', () => {
    expect(shareMessage(hit)).toBe(
      'Hit at McCarren Park, Sat, Dec 19, 9:00 to 10:30 am. Are you in? https://playpaume.com/h/Xq7k2mWp9rTa',
    );
    expect(shareMessage({ ...hit, venueName: null })).toMatch(/^Hit at McCarren Tennis Center,/);
    expect(shareMessage(hit)).not.toMatch(/-?\d{2}\.\d{3}/);
  });

  it('writes both ends of a range that crosses noon', () => {
    expect(timeRangeLabel(new Date('2026-12-19T16:30:00Z'), 90)).toBe('Sat, Dec 19, 11:30 am to 1:00 pm');
  });

  it('accepts only codes the database makes', () => {
    expect(isHitCode('Xq7k2mWp9rTa')).toBe(true);
    expect(isHitCode('Xq7k2mWp9rT')).toBe(false);
    expect(isHitCode('Xq7k2mWp9rT0')).toBe(false);
    expect(isHitCode('lOOk1ngForIt')).toBe(false);
    expect(isHitCode('../../etc/pw')).toBe(false);
    expect(hitLink('Xq7k2mWp9rTa')).toBe('https://playpaume.com/h/Xq7k2mWp9rTa');
  });

  it('counts spots and names who played', () => {
    expect(spotsLine(0)).toBe('Full');
    expect(spotsLine(1)).toBe('1 spot left');
    expect(spotsLine(3)).toBe('3 spots left');
    expect(playedWithLine([])).toBeNull();
    expect(playedWithLine(['nadia'])).toBe('Played with nadia');
    expect(playedWithLine(['nadia', 'sam'])).toBe('Played with nadia and sam');
    expect(playedWithLine(['lee', 'nadia', 'sam'])).toBe('Played with lee, nadia and sam');
  });
});

describe('matches the database', () => {
  it('uses the same levels, spots, note limit and code shape as the migration', () => {
    expect(MIGRATION).toContain(`level in (${LEVELS.map((l) => `'${l.id}'`).join(', ')})`);
    expect(MIGRATION).toContain('spots between 1 and 3');
    expect(SPOTS).toEqual([1, 2, 3]);
    expect(MIGRATION).toContain(`char_length(note) between 1 and ${NOTE_MAX}`);
    expect(MIGRATION).toContain("'^[a-km-np-zA-HJ-NP-Z2-9]{12}$'");
    expect(DURATIONS.every((d) => d >= 30 && d <= 240 && d % 30 === 0)).toBe(true);
    expect(levelLabel('3.5')).toBe('3.5 (self-rated, NTRP scale)');
    for (const l of LEVELS.filter((x) => x.id !== 'newer')) expect(l.label).toMatch(/^\d\.\d\+? \(self-rated, NTRP scale\)$/);
    expect(LEVEL_NOTE).toBe('Not a USTA rating.');
    expect(levelLabel(null)).toBeNull();
  });
});
