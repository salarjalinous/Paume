import {
  allowedSourceUrl,
  briefCredit,
  loadCourtBrief,
  MAX_BRIEF_SOURCES,
  parseBrief,
  plainSummary,
  reportBrief,
  sourceLabel,
  thinSaysMore,
} from '@/lib/courts/brief';
import { shortDay } from '@/lib/dates';

const mockDb: { client: unknown } = { client: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockDb.client }));
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  alertModerators: jest.fn(),
}));

const NOW = new Date(2026, 11, 15, 12);

const source = (over: Record<string, unknown> = {}) => ({
  url: 'https://www.nycgovparks.org/parks/mccarren-park/facilities/tennis',
  title: 'McCarren Park tennis',
  site: 'NYC Parks',
  kind: 'parks',
  published_on: '2026-11-03',
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'b1',
  court_id: 'c1',
  researched_on: '2026-12-15',
  state: 'published',
  summary: '  Players on Reddit say the nets were replaced this fall.  ',
  sources: [source()],
  source_count: 1,
  paume_ratings: 4,
  paume_checkins_90d: 12,
  ...over,
});

describe('parseBrief', () => {
  it('maps a good row and trims the summary', () => {
    expect(parseBrief(row())).toEqual({
      id: 'b1',
      courtId: 'c1',
      researchedOn: '2026-12-15',
      state: 'published',
      summary: 'Players on Reddit say the nets were replaced this fall.',
      sources: [
        {
          url: 'https://www.nycgovparks.org/parks/mccarren-park/facilities/tennis',
          title: 'McCarren Park tennis',
          site: 'NYC Parks',
          kind: 'parks',
          publishedOn: '2026-11-03',
        },
      ],
      paumeRatings: 4,
      paumeCheckins90d: 12,
    });
  });

  it.each([
    ['null', null],
    ['a string', 'brief'],
    ['an array', [row()]],
    ['no id', row({ id: undefined })],
    ['no court', row({ court_id: '' })],
    ['a held brief', row({ state: 'held' })],
    ['an unknown state', row({ state: 'draft' })],
    ['a blank summary', row({ summary: '   ' })],
    ['a summary over 500 characters', row({ summary: 'a'.repeat(501) })],
    ['a summary that is not text', row({ summary: 42 })],
    ['a timestamp for the date', row({ researched_on: '2026-12-15T05:00:00Z' })],
    ['an impossible date', row({ researched_on: '2026-02-30' })],
  ])('drops %s', (_name, raw) => {
    expect(parseBrief(raw)).toBeNull();
  });

  it('drops http, Google, Yelp and Tripadvisor sources and malformed ones, keeping the rest', () => {
    const b = parseBrief(
      row({
        sources: [
          source({ url: 'http://www.nycgovparks.org/x' }),
          source({ url: 'https://www.google.com/maps/place/x' }),
          source({ url: 'https://maps.google.co.uk/x' }),
          source({ url: 'https://maps.app.goo.gl/abc' }),
          source({ url: 'https://www.yelp.com/biz/x' }),
          source({ url: 'https://m.yelp.co.uk/biz/x' }),
          source({ url: 'https://www.tripadvisor.com/x' }),
          source({ url: 'https://someone@google.com/x' }),
          source({ url: 'javascript:alert(1)' }),
          source({ url: 'https://exa mple.org/x' }),
          source({ kind: 'blog' }),
          source({ site: '' }),
          source({ title: 42 }),
          'https://example.org',
          null,
          source({ url: 'https://www.reddit.com/r/tennis/comments/abc', site: 'Reddit', kind: 'forum', published_on: 'soon' }),
          source({ url: 'https://googleblog.example.org/x', site: 'Not Google' }),
        ],
      }),
    );
    expect(b?.sources.map((s) => s.url)).toEqual([
      'https://www.reddit.com/r/tennis/comments/abc',
      'https://googleblog.example.org/x',
    ]);
    // A bad date drops the date, not the source.
    expect(b?.sources[0].publishedOn).toBeNull();
  });

  it('keeps a brief with no usable sources, and treats a missing list as empty', () => {
    expect(parseBrief(row({ sources: 'nope' }))?.sources).toEqual([]);
    expect(parseBrief(row({ sources: undefined }))?.sources).toEqual([]);
  });

  it('cuts nine sources to eight', () => {
    const nine = Array.from({ length: 9 }, (_, i) => source({ url: `https://example.org/${i}` }));
    const b = parseBrief(row({ sources: nine }));
    expect(b?.sources).toHaveLength(MAX_BRIEF_SOURCES);
    expect(b?.sources.at(-1)?.url).toBe('https://example.org/7');
  });

  it('reads counts as whole numbers of zero or more', () => {
    const b = parseBrief(row({ paume_ratings: -3, paume_checkins_90d: '7' }));
    expect(b?.paumeRatings).toBe(0);
    expect(b?.paumeCheckins90d).toBe(0);
  });

  it('drops citation tags and keeps their words (founder report 2026-12-16)', () => {
    const summary =
      'SPORTIME is a members club, but <cite index="20-10">registered non-member Associates can rent court time</cite>, ' +
      'and a <cite index="21-4">$5.00 guest fee applies</cite>.';
    expect(parseBrief(row({ summary }))?.summary).toBe(
      'SPORTIME is a members club, but registered non-member Associates can rent court time, and a $5.00 guest fee applies.',
    );
    expect(plainSummary('Waits < 1 hour<br/> on weekdays')).toBe('Waits < 1 hour on weekdays');
    expect(parseBrief(row({ summary: '<cite index="1-1"></cite>' }))).toBeNull();
  });

  it('keeps a thin brief', () => {
    expect(parseBrief(row({ state: 'thin', summary: 'Not much chatter yet.', sources: [] }))?.state).toBe('thin');
  });
});

describe('allowedSourceUrl', () => {
  it('allows https only, never the banned review sites', () => {
    expect(allowedSourceUrl('https://www.nytimes.com/2026/11/01/nyregion/tennis.html')).toBeTruthy();
    expect(allowedSourceUrl('https://example.org:8443/a?b=c#d')).toBeTruthy();
    expect(allowedSourceUrl('http://example.org')).toBeNull();
    expect(allowedSourceUrl('https://goo.gl/maps/x')).toBeNull();
    expect(allowedSourceUrl('https://GOOGLE.COM')).toBeNull();
    expect(allowedSourceUrl('https://localhost/x')).toBeNull();
    expect(allowedSourceUrl(`https://example.org/${'a'.repeat(2000)}`)).toBeNull();
    expect(allowedSourceUrl(undefined)).toBeNull();
  });
});

describe('briefCredit', () => {
  const brief = (n: number, extra: Record<string, unknown>[] = []) =>
    parseBrief(
      row({ sources: [...Array.from({ length: n }, (_, i) => source({ url: `https://example.org/${i}` })), ...extra] }),
    )!;
  const paume = source({ url: 'https://playpaume.com/courts/c1', site: 'Paume', kind: 'paume' });

  it('counts outside sources, singular and plural, with the research day', () => {
    expect(briefCredit(brief(5), NOW)).toBe('Summarized by AI from 5 sources, researched Dec 15. May be wrong or out of date.');
    expect(briefCredit(brief(1), NOW)).toBe('Summarized by AI from 1 source, researched Dec 15. May be wrong or out of date.');
    expect(briefCredit(brief(1, [paume]), NOW)).toBe('Summarized by AI from 1 source, researched Dec 15. May be wrong or out of date.');
  });

  it('credits Paume players when there is no outside source', () => {
    expect(briefCredit(brief(0), NOW)).toBe('Summarized by AI from Paume players, researched Dec 15. May be wrong or out of date.');
    expect(briefCredit(brief(0, [paume]), NOW)).toBe('Summarized by AI from Paume players, researched Dec 15. May be wrong or out of date.');
  });

  it('labels the brief as AI and says it may be wrong, even with no research day', () => {
    expect(briefCredit({ ...brief(2), researchedOn: 'not a day' }, NOW)).toBe(
      'Summarized by AI from 2 sources. May be wrong or out of date.',
    );
  });

  it('adds the year only when it is not this year', () => {
    expect(briefCredit({ ...brief(2), researchedOn: '2025-12-29' }, NOW)).toBe('Summarized by AI from 2 sources, researched Dec 29, 2025. May be wrong or out of date.');
  });

  it('never shifts the New York date through UTC', () => {
    // Late evening on Dec 15 in New York is already Dec 16 in UTC.
    const lateNight = new Date('2026-12-16T04:30:00Z');
    expect(briefCredit({ ...brief(3), researchedOn: '2026-12-15' }, lateNight)).toMatch(/researched Dec 15\. May be wrong or out of date\.$/);
  });
});

describe('copy helpers', () => {
  it('labels a source by site and date', () => {
    expect(sourceLabel({ site: 'NYC Parks', publishedOn: '2026-11-03' }, NOW)).toBe('NYC Parks, Nov 3');
    expect(sourceLabel({ site: 'Reddit', publishedOn: null }, NOW)).toBe('Reddit');
    expect(sourceLabel({ site: 'Gothamist', publishedOn: '2024-06-01' }, NOW)).toBe('Gothamist, Jun 1, 2024');
  });

  it('shows a thin summary only when it says more than the thin line', () => {
    expect(thinSaysMore('Not much chatter yet.')).toBe(false);
    expect(thinSaysMore('  not much chatter yet ')).toBe(false);
    expect(thinSaysMore('Not much chatter yet. One forum post says the lights are out.')).toBe(true);
  });

  it('shortDay reads only real calendar dates', () => {
    expect(shortDay('2026-01-05', NOW)).toBe('Jan 5');
    expect(shortDay('2026-13-01', NOW)).toBeNull();
    expect(shortDay('2026-1-5', NOW)).toBeNull();
  });
});

describe('server calls', () => {
  afterEach(() => {
    mockDb.client = null;
  });

  it('loads the newest brief for the court and parses it', async () => {
    const calls: unknown[][] = [];
    const chain = {
      select: (...a: unknown[]) => (calls.push(['select', ...a]), chain),
      eq: (...a: unknown[]) => (calls.push(['eq', ...a]), chain),
      order: (...a: unknown[]) => (calls.push(['order', ...a]), chain),
      limit: (...a: unknown[]) => (calls.push(['limit', ...a]), chain),
      maybeSingle: async () => ({ data: row(), error: null }),
    };
    mockDb.client = { from: (t: string) => (calls.push(['from', t]), chain) };
    const b = await loadCourtBrief('c1');
    expect(b?.id).toBe('b1');
    expect(calls).toContainEqual(['from', 'court_briefs']);
    expect(calls).toContainEqual(['eq', 'court_id', 'c1']);
    expect(calls).toContainEqual(['order', 'researched_on', { ascending: false }]);
    expect(calls).toContainEqual(['limit', 1]);
    // Never asks for the columns clients may not read.
    expect(String(calls.find((c) => c[0] === 'select')?.[1])).not.toMatch(/model|run_id|created_at/);
  });

  it('returns null without a backend, on an error, or for another court', async () => {
    expect(await loadCourtBrief('c1')).toBeNull();
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: jest.fn(
        async (): Promise<{ data: unknown; error: { message: string } | null }> => ({ data: null, error: { message: 'offline' } }),
      ),
    };
    mockDb.client = { from: () => chain };
    expect(await loadCourtBrief('c1')).toBeNull();
    chain.maybeSingle.mockResolvedValueOnce({ data: row({ court_id: 'c2' }), error: null });
    expect(await loadCourtBrief('c1')).toBeNull();
  });

  it('reports a brief through report_content and alerts moderators', async () => {
    const rpc = jest.fn(async () => ({ data: 'r1', error: null }));
    mockDb.client = { rpc };
    await reportBrief('b1', 'inaccurate');
    expect(rpc).toHaveBeenCalledWith('report_content', { p_kind: 'brief', p_target: 'b1', p_reason: 'inaccurate' });
    expect(jest.requireMock('@/lib/social/api').alertModerators).toHaveBeenCalled();
  });

  it('turns a rate limit into a friendly message', async () => {
    mockDb.client = { rpc: async () => ({ data: null, error: { message: 'too many report attempts' } }) };
    await expect(reportBrief('b1', 'spam')).rejects.toThrow(/a lot of reports today/);
  });
});
