import { courtListOpenLine, courtOpenLine } from '@/lib/courts/describe';
import { clockLabel, hhmmMinutes, hoursTodayLine, todayIntervals, type CourtHours } from '@/lib/courts/hours';
import { clearCourtHoursForTests, HOURS_IDS_PER_CALL, withHours } from '@/lib/courts/hours-api';

const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const every = (open: string, close: string): CourtHours => Object.fromEntries(DAYS.map((d) => [d, [[open, close]]]));

// New York wall-clock instants (EST, UTC-5, in December). Dec 16, 2026 is a Wednesday.
const WED_NOON = new Date('2026-12-16T17:00:00Z');
const WED_LATE = new Date('2026-12-17T04:30:00Z'); // Wed 11:30 PM in New York, already Thursday in UTC
const SUN = new Date('2026-12-20T15:00:00Z');

describe('hoursTodayLine', () => {
  it('reads the posted hours for the New York day', () => {
    expect(hoursTodayLine(every('06:00', '24:00'), WED_NOON)).toBe('Open today 6 AM to midnight');
    expect(hoursTodayLine(every('07:30', '23:30'), WED_NOON)).toBe('Open today 7:30 AM to 11:30 PM');
    expect(hoursTodayLine({ wed: [['08:00', '12:00'], ['13:00', '22:00']] }, WED_NOON)).toBe('Open today 8 AM to noon and 1 PM to 10 PM');
  });

  it('uses New York time, not the phone or UTC date', () => {
    // UTC already says Thursday; New York is still Wednesday.
    expect(hoursTodayLine({ wed: [['06:00', '24:00']], thu: [['09:00', '17:00']] }, WED_LATE)).toBe('Open today 6 AM to midnight');
  });

  it('says closed today for a day the venue does not list, or lists empty', () => {
    expect(hoursTodayLine({ mon: [['07:00', '23:00']] }, WED_NOON)).toBe('Closed today');
    expect(hoursTodayLine({ wed: [] , mon: [['07:00', '23:00']] }, WED_NOON)).toBe('Closed today');
  });

  it('is null when hours are unknown, so callers fall back', () => {
    expect(hoursTodayLine(null, WED_NOON)).toBeNull();
    expect(hoursTodayLine(undefined, WED_NOON)).toBeNull();
  });

  it('joins a night that runs past midnight into one interval', () => {
    const late: CourtHours = { wed: [['06:00', '24:00']], thu: [['00:00', '01:00'], ['06:00', '24:00']] };
    expect(todayIntervals(late, WED_NOON)).toEqual([[360, 1500]]);
    expect(hoursTodayLine(late, WED_NOON)).toBe('Open today 6 AM to 1 AM');
    // Thursday does not repeat Wednesday's tail.
    expect(hoursTodayLine(late, new Date('2026-12-17T17:00:00Z'))).toBe('Open today 6 AM to midnight');
  });

  it('ignores malformed entries instead of showing them', () => {
    expect(hoursTodayLine({ sun: [['9:00', '17:00'], ['22:00', '08:00'], ['08:00', '18:00']] } as CourtHours, SUN)).toBe(
      'Open today 8 AM to 6 PM',
    );
  });
});

describe('clock labels', () => {
  it('reads like a sign', () => {
    expect(clockLabel(0)).toBe('midnight');
    expect(clockLabel(1440)).toBe('midnight');
    expect(clockLabel(720)).toBe('noon');
    expect(clockLabel(390)).toBe('6:30 AM');
    expect(clockLabel(780)).toBe('1 PM');
    expect(clockLabel(1500)).toBe('1 AM');
    expect(hhmmMinutes('24:00')).toBe(1440);
    expect(hhmmMinutes('24:30')).toBeNull();
  });
});

describe('open lines with hours', () => {
  const base = { status: 'open' as const, inSeason: true, sourceName: 'paume_curated' };

  it('list rows show today\'s hours in place of the season tail', () => {
    expect(courtListOpenLine({ ...base, hours: every('06:00', '24:00') }, WED_NOON)).toBe('Open today 6 AM to midnight');
    expect(courtListOpenLine({ ...base, seasonOpenMd: 1015, seasonCloseMd: 427, hours: every('08:00', '22:00') }, WED_NOON)).toBe(
      'Open today 8 AM to 10 PM',
    );
    expect(courtListOpenLine({ ...base, hours: { mon: [['07:00', '23:00']] } }, WED_NOON)).toBe('Closed today');
  });

  it('without hours, list rows keep the season line', () => {
    expect(courtListOpenLine({ ...base, hours: null }, WED_NOON)).toBe('Open today, year round');
    expect(courtListOpenLine({ ...base }, WED_NOON)).toBe('Open today, year round');
  });

  it('closed, out of season and unconfirmed courts never show hours', () => {
    const hours = every('06:00', '24:00');
    expect(courtListOpenLine({ ...base, status: 'closed', hours }, WED_NOON)).toBe('Closed');
    expect(courtListOpenLine({ ...base, inSeason: false, seasonOpenMd: 1015, seasonCloseMd: 427, hours }, WED_NOON)).toBe(
      'Closed for the season, reopens Oct 15',
    );
    expect(courtListOpenLine({ ...base, status: 'unknown', hours }, WED_NOON)).toBe('Opening hours not confirmed');
    expect(courtOpenLine({ status: 'closed', inSeason: true, hours }, WED_NOON)).toBe('Closed');
  });

  it('the court page shows today\'s hours, and stays quiet without them', () => {
    expect(courtOpenLine({ status: 'open', inSeason: true, hours: every('07:00', '23:00') }, WED_NOON)).toBe('Open today 7 AM to 11 PM');
    expect(courtOpenLine({ status: 'open', inSeason: true, hours: null }, WED_NOON)).toBeNull();
    expect(courtOpenLine({ status: 'open', inSeason: true }, WED_NOON)).toBeNull();
  });
});

describe('withHours', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const C = '00000000-0000-4000-8000-00000000000c';
  const calls: { cols: string; ids: string[] }[] = [];
  let table: Record<string, CourtHours | null> = {};
  let fail = false;

  beforeEach(() => {
    clearCourtHoursForTests();
    calls.length = 0;
    fail = false;
    table = { [A]: every('06:00', '23:00'), [B]: null };
    mockClient.value = {
      from: (name: string) => ({
        select: (cols: string) => ({
          in: async (_col: string, ids: string[]) => {
            expect(name).toBe('courts');
            calls.push({ cols, ids });
            if (fail) return { data: null, error: { message: 'down' } };
            // RLS: courts the client may not read (C) come back as nothing.
            return { data: ids.filter((id) => id in table).map((id) => ({ id, hours: table[id] })), error: null };
          },
        }),
      }),
    };
  });

  it('adds hours by id, null for courts without, and reads each court once a session', async () => {
    const out = await withHours([{ id: A }, { id: B }, { id: C }, { id: 'sample-court' }]);
    expect(out).toEqual([{ id: A, hours: every('06:00', '23:00') }, { id: B, hours: null }, { id: C, hours: null }, { id: 'sample-court' }]);
    expect(calls).toEqual([{ cols: 'id, hours', ids: [A, B, C] }]);
    await withHours([{ id: A }, { id: B }]);
    expect(calls).toHaveLength(1);
  });

  it('reads in chunks short enough for a URL', async () => {
    const ids = Array.from({ length: HOURS_IDS_PER_CALL + 5 }, (_, i) => `00000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}`);
    await withHours(ids.map((id) => ({ id })));
    expect(calls.map((c) => c.ids.length)).toEqual([HOURS_IDS_PER_CALL, 5]);
  });

  it('a failed read leaves courts as they were and tries again next time', async () => {
    fail = true;
    expect(await withHours([{ id: A }])).toEqual([{ id: A }]);
    fail = false;
    expect(await withHours([{ id: A }])).toEqual([{ id: A, hours: every('06:00', '23:00') }]);
  });

  it('never fails a load, even on a client without table reads', async () => {
    mockClient.value = { rpc: jest.fn() };
    expect(await withHours([{ id: A }])).toEqual([{ id: A }]);
  });

  it('does nothing without a backend', async () => {
    mockClient.value = null;
    const courts = [{ id: A, hours: every('09:00', '17:00') }];
    expect(await withHours(courts)).toBe(courts);
  });
});
