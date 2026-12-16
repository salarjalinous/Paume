import assert from 'node:assert/strict';
import { test } from 'node:test';

import type Anthropic from '@anthropic-ai/sdk';

import {
  BLOCKED_DOMAINS,
  blockedUrl,
  checkBrief,
  FETCH_BLOCKED_DOMAINS,
  MAX_SOURCES,
  normalizeUrl,
  personNames,
  plainText,
  seenUrls,
  THIN_TEXT,
} from '../src/briefs/checks.ts';
import { centsUp, MODEL, requestCostUsd } from '../src/briefs/cost.ts';
import { isActive, planRun, quietGroup, weekIndex } from '../src/briefs/plan.ts';
import { courtMessage, SUBMIT_TOOL, SYSTEM, WEB_TOOLS } from '../src/briefs/prompt.ts';
import { researchCourt } from '../src/briefs/research.ts';
import type { CourtForBrief, ModelBrief } from '../src/briefs/types.ts';

const court = (over: Partial<CourtForBrief> = {}): CourtForBrief => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'McCarren Park Tennis Courts',
  borough: 'Brooklyn',
  address: null,
  latitude: 40.72118,
  longitude: -73.95123,
  operator: 'NYC Parks',
  access: 'permit',
  status: 'open',
  surfaces: ['hard'],
  indoor: false,
  websiteUrl: null,
  curated: false,
  paumeRatings: 0,
  checkins90d: 0,
  checkins30d: 0,
  lastBrief: null,
  ...over,
});

const REDDIT = 'https://www.reddit.com/r/tennis/comments/abc/mccarren_waits';
const PARKS = 'https://www.nycgovparks.org/parks/mccarren-park/facilities/tennis';
const seen = new Set([REDDIT, PARKS]);
const src = (url: string, kind = 'forum') => ({ url, title: 'Page', site: 'Site', kind, published_on: null });
const brief = (over: Partial<ModelBrief> = {}): ModelBrief => ({
  summary: 'Players on Reddit say weekend waits run over an hour. NYC Parks lists 7 hard courts.',
  sources: [src(REDDIT), src(PARKS, 'parks')],
  catalog_leads: [],
  ...over,
});

// --- checks -------------------------------------------------------------------------

test('normalizeUrl: https only, lowercase host, no fragment or trailing slash', () => {
  assert.equal(normalizeUrl('https://WWW.Example.com/a/#top'), 'https://www.example.com/a');
  assert.equal(normalizeUrl('http://example.com/a'), null);
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('not a url'), null);
});

test('blockedUrl: Google, Yelp and Tripadvisor hosts, not look-alikes', () => {
  for (const u of ['https://www.google.com/maps/x', 'https://maps.google.com/?cid=1', 'https://goo.gl/maps/x',
    'https://www.google.co.uk/x', 'https://m.yelp.com/biz/x', 'https://www.tripadvisor.com/x']) {
    assert.equal(blockedUrl(u), true, u);
  }
  for (const u of ['https://www.youtube.com/watch?v=goo', 'https://googleplex-tennis.example/x', REDDIT]) {
    assert.equal(blockedUrl(u), false, u);
  }
});

test('seenUrls: search results and fetched pages, never errors or other blocks', () => {
  const got = seenUrls([
    { type: 'text', content: 'https://invented.example/x' },
    { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: REDDIT + '/' }] },
    { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } },
    { type: 'web_fetch_tool_result', content: { type: 'web_fetch_result', url: PARKS + '#hours' } },
    { type: 'web_fetch_tool_result', content: { type: 'web_fetch_tool_error', url: 'https://x.example' } },
  ]);
  assert.deepEqual([...got].sort(), [PARKS, REDDIT].sort());
});

test('a well-sourced brief is published with its sources', () => {
  const c = checkBrief(brief(), seen, 0);
  assert.equal(c.state, 'published');
  assert.deepEqual(c.problems, []);
  assert.deepEqual(c.sources.map((s) => s.kind), ['forum', 'parks']);
});

test('one outside source and few Paume ratings is thin; 3 Paume ratings is enough', () => {
  assert.equal(checkBrief(brief({ sources: [src(PARKS, 'parks')] }), seen, 2).state, 'thin');
  assert.equal(checkBrief(brief({ sources: [src(PARKS, 'parks')] }), seen, 3).state, 'published');
  const empty = checkBrief(brief({ summary: '  ', sources: [] }), seen, 0);
  assert.equal(empty.state, 'thin');
  assert.equal(empty.summary, THIN_TEXT);
});

test('an invented link holds the whole brief and keeps no sources', () => {
  const c = checkBrief(brief({ sources: [src(REDDIT), src('https://made-up.example/review')] }), seen, 0);
  assert.equal(c.state, 'held');
  assert.deepEqual(c.sources, []);
  assert.match(c.problems[0], /not returned/);
  assert.match(c.summary, /^Held: /);
});

test('Google, Yelp or Tripadvisor sources hold the brief even when the search returned them', () => {
  const g = 'https://www.google.com/maps/place/mccarren';
  const c = checkBrief(brief({ sources: [src(g)] }), new Set([...seen, g]), 0);
  assert.equal(c.state, 'held');
  assert.match(c.problems[0], /blocked/);
});

test('citation tags are dropped and their words kept (founder report 2026-12-16)', () => {
  const raw =
    'SPORTIME is a members club, but <cite index="20-10">registered non-member Associates can rent court time</cite>, and a ' +
    '<cite index="21-4">$5.00 guest fee applies</cite>.';
  const c = checkBrief(brief({ summary: raw }), seen, 0);
  assert.equal(c.state, 'published');
  assert.equal(
    c.summary,
    'SPORTIME is a members club, but registered non-member Associates can rent court time, and a $5.00 guest fee applies.',
  );
  assert.equal(plainText('Lights on<br/> until 10. Waits <b>long</b>'), 'Lights on until 10. Waits long');
  // A lone "<" in prose is not a tag.
  assert.equal(plainText('Waits under 30 min, < 1 hour on weekends'), 'Waits under 30 min, < 1 hour on weekends');
  // Tags around nothing leave the thin line, not an empty summary.
  assert.equal(checkBrief(brief({ summary: '<cite index="1-1"></cite>' }), seen, 0).summary, THIN_TEXT);
});

test('personal details and rule-breaking tips hold the brief, and the held text drops them', () => {
  const cases = [
    'Ask coach Dan at dan.smith@gmail.com for open times.',
    'Call 718-555-0134 to book.',
    'u/tennisguy says the nets are new.',
    'According to @queensrally the lights stay on late.',
    'Locals hop the fence after hours when courts are locked.',
  ];
  for (const summary of cases) {
    const c = checkBrief(brief({ summary }), seen, 0);
    assert.equal(c.state, 'held', summary);
    assert.ok(!c.summary.includes('@gmail') && !c.summary.includes('555'), c.summary);
  }
});

test('an over-long summary is cut at the last whole sentence that fits; one with no sentence end is held', () => {
  const long = 'Players on Reddit say weekend waits run long. '.repeat(12).trim();
  const c = checkBrief(brief({ summary: long }), seen, 0);
  assert.equal(c.state, 'published');
  assert.ok(c.summary.length <= 500 && c.summary.endsWith('long.'), c.summary);
});

test('summary over 500 characters with no sentence end is held; sources are deduped, capped at 8, dates validated', () => {
  assert.equal(checkBrief(brief({ summary: 'x'.repeat(501) }), seen, 0).state, 'held');
  const urls = Array.from({ length: 10 }, (_, i) => `https://news.example/story-${i}`);
  const many = checkBrief(
    brief({ sources: [src(urls[0]), src(urls[0] + '/'), ...urls.slice(1).map((u) => ({ ...src(u, 'news'), published_on: '2026-02-30' }))] }),
    new Set(urls),
    0,
  );
  assert.equal(many.state, 'published');
  assert.equal(many.sources.length, MAX_SOURCES);
  assert.equal(new Set(many.sources.map((s) => s.url)).size, MAX_SOURCES);
  assert.ok(many.sources.every((s) => s.published_on === undefined));
  const dated = checkBrief(brief({ sources: [{ ...src(REDDIT), published_on: '2026-11-30' }, src(PARKS, 'parks')] }), seen, 0);
  assert.equal(dated.sources[0].published_on, '2026-11-30');
});

test('unknown source kinds become news; catalog leads must be seen, https and not blocked', () => {
  const lead = 'https://www.nycgovparks.org/parks/other-park/facilities/tennis';
  const c = checkBrief(
    brief({
      sources: [src(REDDIT, 'paume'), src(PARKS, 'parks')],
      catalog_leads: [{ name: 'Other Park courts', url: lead }, { name: 'Ghost courts', url: 'https://ghost.example' }],
    }),
    new Set([...seen, lead]),
    0,
  );
  assert.equal(c.sources[0].kind, 'news');
  assert.deepEqual(c.catalogLeads, [{ name: 'Other Park courts', url: lead }]);
});

// --- plan ---------------------------------------------------------------------------

test('weekIndex counts Mondays; quietGroup is fixed per id and in 0..3', () => {
  assert.equal(weekIndex('2026-12-14') + 1, weekIndex('2026-12-21'));
  assert.equal(weekIndex('2026-12-14'), weekIndex('2026-12-20'));
  const g = quietGroup('a3c00000-0000-0000-0000-000000000000');
  assert.equal(g, quietGroup('a3c00000-0000-0000-0000-000000000000'));
  assert.ok(g >= 0 && g < 4);
});

test('active: curated, a sourced last brief, or a recent check-in', () => {
  assert.equal(isActive(court()), false);
  assert.equal(isActive(court({ curated: true })), true);
  assert.equal(isActive(court({ checkins30d: 1 })), true);
  assert.equal(isActive(court({ lastBrief: { researchedOn: '2026-12-07', sourceCount: 2, urls: [] } })), true);
  assert.equal(isActive(court({ lastBrief: { researchedOn: '2026-12-07', sourceCount: 1, urls: [] } })), false);
});

test('a court whose newest brief is held is redone first', () => {
  const held = court({ lastBrief: { researchedOn: '2026-12-15', sourceCount: 0, urls: [], held: true } });
  assert.deepEqual(planRun([held], '2026-12-21', 'weekly').map((p) => p.why), ['new']);
});

test('a plain-http source is dropped without holding the brief', () => {
  const c = checkBrief(brief({ sources: [src(REDDIT), src(PARKS, 'parks'), src('http://old-blog.example/post')] }), seen, 0);
  assert.equal(c.state, 'published');
  assert.equal(c.sources.length, 2);
});

test('weekly plan: new courts first, then active, then the quiet group that is due', () => {
  const today = '2026-12-21';
  const due = weekIndex(today) % 4;
  const idFor = (group: number, n: number) => `${(group + 4 * n).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const old = { researchedOn: '2026-11-23', sourceCount: 0, urls: [] };
  const courts = [
    court({ id: idFor((due + 1) % 4, 1), lastBrief: old }), // quiet, not due
    court({ id: idFor(due, 2), lastBrief: old }), // quiet, due
    court({ id: idFor(due, 3), lastBrief: { ...old, researchedOn: '2026-12-07' } }), // due group, too recent
    court({ id: idFor(0, 4), curated: true, lastBrief: { ...old, researchedOn: '2026-12-14' } }), // active
    court({ id: idFor(1, 5) }), // new
    court({ id: idFor(2, 6), lastBrief: { ...old, researchedOn: today } }), // already done today
  ];
  const plan = planRun(courts, today, 'weekly');
  assert.deepEqual(plan.map((p) => [p.court.id, p.why]), [
    [idFor(1, 5), 'new'],
    [idFor(0, 4), 'active'],
    [idFor(due, 2), 'quiet'],
  ]);
  assert.equal(planRun(courts, today, 'backfill').length, 5);
});

// --- cost ---------------------------------------------------------------------------

test('cost: Haiku 5.5 rates, the long-prompt rate past 100K, searches at a cent', () => {
  assert.equal(MODEL, 'claude-haiku-5-5');
  const short = requestCostUsd({ input_tokens: 25_000, output_tokens: 1_500, server_tool_use: { web_search_requests: 2 } });
  assert.ok(Math.abs(short - (0.0025 + 0.00075 + 0.02)) < 1e-9, String(short));
  const long = requestCostUsd({ input_tokens: 90_000, cache_read_input_tokens: 20_000, output_tokens: 1_000 });
  assert.ok(Math.abs(long - (110_000 * 0.5 + 1_000 * 2.5) / 1e6) < 1e-9, String(long));
  assert.equal(centsUp(0.141), 0.15);
  assert.equal(centsUp(0.14), 0.14);
});

test('a summary that names a person is held, and the held text never repeats the name', () => {
  const own = ['Billie Jean King National Tennis Center', 'USTA Billie Jean King National Tennis Center', 'USTA', null];
  for (const summary of [
    'Players on Reddit say coach Maria Lopez runs the Saturday clinic.',
    'A news story says manager John Smith was fired.',
    "Locals praise Dave Kowalski's lessons.",
  ]) {
    const c = checkBrief(brief({ summary }), seen, 0, own);
    assert.equal(c.state, 'held', summary);
    assert.ok(c.problems.includes('summary may name a person'), summary);
    assert.ok(!/Maria|Lopez|Smith|Kowalski/.test(c.summary), c.summary);
  }
  // The court's and venue's own names, places, dates and sentence starts are not people.
  for (const summary of [
    'Players on Reddit say weekend waits run over an hour. NYC Parks lists 7 hard courts.',
    'NYC Parks says Billie Jean King National Tennis Center sells indoor time from October to May.',
    'Players say Central Park and Forest Hills fill up on Saturday Morning.',
    'Gothamist reports Randall Island courts reopen in April. The New York Times covered the bubble.',
    'Not much chatter yet; NYC Parks lists 6 hard courts here.',
  ]) {
    const c = checkBrief(brief({ summary }), seen, 0, own);
    assert.equal(c.state, 'published', summary);
  }
});

test('personNames: pairs outside the court names, possessives trimmed', () => {
  assert.deepEqual(personNames("Ask for Dave Kowalski's lessons at Sutton East.", ['Sutton East Tennis Club']), ['Dave Kowalski']);
  assert.deepEqual(personNames('Cary Leeds Center has 20 courts.', ['Cary Leeds Center for Tennis']), []);
  // Without its own names, a venue named for a person reads as a person: safe, it only holds.
  assert.deepEqual(personNames('Cary Leeds Center has 20 courts.', []), ['Cary Leeds']);
  assert.deepEqual(personNames('Ana Ivanovic played here.', ['McCarren Park']), ['Ana Ivanovic']);
});

test('Reddit is blocked for fetch only: still allowed in search results and as a source', () => {
  const [search, fetch] = WEB_TOOLS;
  assert.equal(search.name, 'web_search');
  assert.equal(fetch.name, 'web_fetch');
  assert.ok(!search.blocked_domains.includes('reddit.com'));
  assert.ok(fetch.blocked_domains.includes('reddit.com'));
  assert.deepEqual(FETCH_BLOCKED_DOMAINS.filter((d) => d !== 'reddit.com'), BLOCKED_DOMAINS);
  assert.equal(blockedUrl(REDDIT), false);
  assert.match(SYSTEM, /Reddit pages cannot be fetched/);
});

test('prompt: never repeats claims of crime, fraud, discrimination, violations or closing unless a government page says so', () => {
  assert.ok(
    SYSTEM.includes(
      'Never repeat claims that a business, its staff or any person committed a crime, fraud, discrimination, or a safety or health violation, or is closing or in financial trouble, unless an NYC Parks or other government page states it.',
    ),
  );
});

// --- prompt -------------------------------------------------------------------------

test('prompt: no em dashes, strict submit tool, Google and Yelp blocked, direct results only', () => {
  assert.ok(!SYSTEM.includes('\u2014') && !SYSTEM.includes('\u2013'));
  assert.equal(SUBMIT_TOOL.strict, true);
  assert.equal(SUBMIT_TOOL.input_schema.additionalProperties, false);
  for (const t of WEB_TOOLS) {
    assert.ok(t.blocked_domains.includes('google.com') && t.blocked_domains.includes('yelp.com'));
    assert.deepEqual(t.allowed_callers, ['direct']);
  }
  const msg = courtMessage(court({ status: 'closed', paumeRatings: 4, checkins90d: 9 }), '2026-12-21');
  assert.match(msg, /McCarren Park Tennis Courts/);
  assert.match(msg, /closed right now/);
  assert.match(msg, /4 ratings/);
  assert.match(msg, /Location: 40\.7212, -73\.9512/);
  assert.match(SYSTEM, /first person/);
  assert.match(SYSTEM, /no citation tags/);
  assert.doesNotMatch(msg, /user|username|@/i);
});

// --- research -----------------------------------------------------------------------

type Body = Anthropic.MessageCreateParamsNonStreaming;
const usage = (searches = 0) => ({ input_tokens: 20_000, output_tokens: 800, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } });
const message = (content: unknown[], stop: string, searches = 0) =>
  ({ id: 'm', type: 'message', role: 'assistant', model: MODEL, content, stop_reason: stop, usage: usage(searches) }) as unknown as Anthropic.Message;

test('research: resumes a paused turn, collects seen links across turns, returns the submitted brief', async () => {
  const bodies: Body[] = [];
  const replies = [
    message([{ type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: REDDIT, title: 't', encrypted_content: 'x', page_age: null }] }], 'pause_turn', 2),
    message([
      { type: 'web_fetch_tool_result', tool_use_id: 'f1', content: { type: 'web_fetch_result', url: PARKS, retrieved_at: null, content: {} } },
      { type: 'tool_use', id: 't1', name: 'submit_brief', input: brief() },
    ], 'tool_use', 1),
  ];
  const r = await researchCourt(async (b) => { bodies.push(structuredClone(b)); return replies.shift()!; }, court(), '2026-12-21');
  assert.equal(r.error, null);
  assert.deepEqual([...r.seen].sort(), [PARKS, REDDIT].sort());
  assert.equal(r.usage.webSearches, 3);
  assert.equal(r.usage.inputTokens, 40_000);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].model, 'claude-haiku-5-5');
  assert.equal(bodies[1].messages.length, 2, 'paused content goes back as the assistant turn, no extra user message');
  assert.equal(checkBrief(r.brief!, r.seen, 0).state, 'published');
});

test('research: one nudge when the model answers in text, then gives up', async () => {
  const bodies: Body[] = [];
  const r = await researchCourt(async (b) => { bodies.push(structuredClone(b)); return message([{ type: 'text', text: 'Here you go' }], 'end_turn'); }, court(), '2026-12-21');
  assert.equal(r.brief, null);
  assert.match(r.error!, /end_turn/);
  assert.equal(bodies.length, 2);
  const last = bodies[1].messages.at(-1)!;
  assert.equal(last.role, 'user');
  assert.match(String(last.content), /submit_brief/);
});

test('research: a refusal or max_tokens stop returns an error, not a brief', async () => {
  for (const stop of ['refusal', 'max_tokens']) {
    const r = await researchCourt(async () => message([], stop), court(), '2026-12-21');
    assert.equal(r.brief, null);
    assert.match(r.error!, new RegExp(stop));
  }
});
