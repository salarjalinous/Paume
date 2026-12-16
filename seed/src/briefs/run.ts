/**
 * The weekly "Word on the court" run (docs/specs/court-briefs.md).
 * Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ANTHROPIC_API_KEY=... node src/briefs/run.ts
 * Options (env): BRIEF_KIND weekly|backfill (default weekly), BRIEF_LIMIT (most courts this
 * run), BRIEF_MONTHLY_CAP_USD (default 60), BRIEF_DRY_RUN=1 (research and print, write nothing),
 * BRIEF_CONCURRENCY (default 4).
 *
 * Runs only in GitHub Actions with the service role key. Reads courts, Paume rating and
 * check-in counts (court and day only, never who), and earlier briefs; writes court_briefs
 * and one brief_runs row. Stops when this month's research cost would pass the cap.
 */
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';

import { checkBrief } from './checks.ts';
import { centsUp, MODEL } from './cost.ts';
import { daysBetween, planRun } from './plan.ts';
import { researchCourt } from './research.ts';
import type { CatalogLead, CourtForBrief } from './types.ts';
import { CURATED_SOURCE } from '../curated/map.ts';

const env = process.env;
const url = env.SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is required');
const kind = env.BRIEF_KIND === 'backfill' ? 'backfill' : 'weekly';
const limit = Number(env.BRIEF_LIMIT) > 0 ? Math.floor(Number(env.BRIEF_LIMIT)) : Infinity;
const capUsd = Number(env.BRIEF_MONTHLY_CAP_USD) > 0 ? Number(env.BRIEF_MONTHLY_CAP_USD) : 60;
const dryRun = env.BRIEF_DRY_RUN === '1' || env.BRIEF_DRY_RUN === 'true';
const concurrency = Math.min(Math.max(Number(env.BRIEF_CONCURRENCY) || 4, 1), 8);
/** Each court's newest brief is always kept; older ones go after 12 weeks. */
const KEEP_DAYS = 84;

const db = createClient(url, key, { auth: { persistSession: false } });
const anthropic = new Anthropic({ maxRetries: 4 });

const nyDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d);
const today = nyDay(new Date());
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

type CourtRow = {
  id: string; name: string; borough: string | null; address: string | null; operator: string | null;
  access: string; status: string; review_status: string; opted_out: boolean; surfaces: string[];
  indoor: boolean | null; website_url: string | null; source_name: string;
  // A many-to-one embed: one object, typed as a list by the untyped client.
  venues: { name: string | null } | Array<{ name: string | null }> | null;
};
type BriefRow = { id: string; court_id: string; researched_on: string; state: string; source_count: number; sources: Array<{ url: string }> };

const courtsRaw = await all<CourtRow>((a, b) =>
  db.from('courts')
    .select('id, name, borough, address, operator, access, status, review_status, opted_out, surfaces, indoor, website_url, source_name, venues(name)')
    .order('id').range(a, b));
// The same filter clients see (RLS): never private, opted out, removed or rejected courts.
const visible = courtsRaw.filter((c) => !c.opted_out && c.access !== 'private' && c.status !== 'removed' && c.review_status !== 'rejected');

// Pins come from courts_by_id (lat/lng as numbers), to tell apart generic names like "Tennis Courts".
const pins = new Map<string, { latitude: number; longitude: number }>();
for (let i = 0; i < visible.length; i += 200) {
  const { data, error } = await db.rpc('courts_by_id', { p_ids: visible.slice(i, i + 200).map((c) => c.id) });
  if (error) throw error;
  for (const r of (data ?? []) as Array<{ id: string; latitude: number; longitude: number }>) {
    pins.set(r.id, { latitude: r.latitude, longitude: r.longitude });
  }
}

const since12m = new Date(Date.now() - 365 * 86_400_000).toISOString();
const ratings = await all<{ court_id: string }>((a, b) =>
  db.from('court_ratings').select('court_id').eq('status', 'counted').gte('created_at', since12m).order('id').range(a, b));
const checkins = await all<{ court_id: string | null; played_on: string }>((a, b) =>
  db.from('checkins').select('court_id, played_on').eq('status', 'verified').gte('played_on', addDays(today, -90)).order('id').range(a, b));
const briefs = await all<BriefRow>((a, b) =>
  db.from('court_briefs').select('id, court_id, researched_on, state, source_count, sources').order('id').range(a, b));

const count = <T>(rows: T[], keyOf: (r: T) => string | null) => {
  const m = new Map<string, number>();
  for (const r of rows) { const k = keyOf(r); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return m;
};
const ratingCount = count(ratings, (r) => r.court_id);
const checkin90 = count(checkins, (r) => r.court_id);
const checkin30 = count(checkins.filter((r) => daysBetween(r.played_on, today) <= 30), (r) => r.court_id);
const newest = new Map<string, BriefRow>();
for (const b of briefs) {
  const cur = newest.get(b.court_id);
  if (!cur || b.researched_on > cur.researched_on) newest.set(b.court_id, b);
}

const courts: CourtForBrief[] = visible.map((c) => {
  const last = newest.get(c.id);
  return {
    id: c.id, name: c.name, venueName: (Array.isArray(c.venues) ? c.venues[0]?.name : c.venues?.name) ?? null, borough: c.borough, address: c.address, operator: c.operator, access: c.access,
    latitude: pins.get(c.id)?.latitude ?? null, longitude: pins.get(c.id)?.longitude ?? null,
    status: c.status, surfaces: c.surfaces ?? [], indoor: c.indoor, websiteUrl: c.website_url,
    curated: c.source_name === CURATED_SOURCE,
    paumeRatings: ratingCount.get(c.id) ?? 0, checkins90d: checkin90.get(c.id) ?? 0, checkins30d: checkin30.get(c.id) ?? 0,
    lastBrief: last
      ? { researchedOn: last.researched_on, sourceCount: last.source_count, urls: (last.sources ?? []).map((s) => s.url), held: last.state === 'held' }
      : null,
  };
});

const plan = planRun(courts, today, kind).slice(0, limit);

// This month's spend so far (New York month), for the cap.
const monthStart = `${today.slice(0, 7)}-01`;
const { data: monthRuns, error: monthErr } = await db.from('brief_runs').select('cost_usd, started_at').gte('started_at', `${monthStart}T05:00:00Z`);
if (monthErr) throw monthErr;
const spentBefore = (monthRuns ?? []).reduce((s, r) => s + Number(r.cost_usd), 0);
console.log(`${today}: ${visible.length} visible courts, ${plan.length} planned (${kind}), $${spentBefore.toFixed(2)} spent this month, cap $${capUsd}`);

const totals = { published: 0, thin: 0, held: 0, failed: 0, webSearches: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
const leads = new Map<string, CatalogLead>();
let stoppedReason: string | null = null;
let runId: string | null = null;
if (!dryRun) {
  const { data, error } = await db.from('brief_runs').insert({ kind, courts_planned: plan.length }).select('id').single();
  if (error) throw error;
  runId = data.id as string;
}

async function saveRun(finished: boolean) {
  if (!runId) return;
  const { error } = await db.from('brief_runs').update({
    published: totals.published, thin: totals.thin, held: totals.held, failed: totals.failed,
    web_searches: totals.webSearches, input_tokens: totals.inputTokens, output_tokens: totals.outputTokens,
    cost_usd: centsUp(totals.costUsd), stopped_reason: stoppedReason,
    catalog_leads: [...leads.values()].slice(0, 200),
    ...(finished ? { finished_at: new Date().toISOString() } : {}),
  }).eq('id', runId);
  if (error) console.error(`run row: ${error.message}`);
}

// Leave room for the courts in flight: each costs a few cents at most.
const RESERVE_PER_COURT = 0.1;
let next = 0;
let done = 0;
async function worker() {
  while (next < plan.length && !stoppedReason) {
    if (spentBefore + totals.costUsd + RESERVE_PER_COURT * concurrency >= capUsd) {
      stoppedReason = 'cost_cap';
      break;
    }
    const { court } = plan[next++];
    try {
      const r = await researchCourt((body) => anthropic.messages.create(body), court, today);
      totals.webSearches += r.usage.webSearches;
      totals.inputTokens += r.usage.inputTokens;
      totals.outputTokens += r.usage.outputTokens;
      totals.costUsd += r.usage.costUsd;
      if (!r.brief) throw new Error(r.error ?? 'no brief');
      const checked = checkBrief(r.brief, r.seen, court.paumeRatings, [court.name, court.venueName, court.operator, court.address]);
      totals[checked.state]++;
      for (const l of checked.catalogLeads) leads.set(l.url, l);
      if (checked.problems.length) console.log(`held ${court.id}: ${checked.problems.join('; ')}`);
      if (dryRun) {
        console.log(JSON.stringify({ court: court.name, state: checked.state, summary: checked.summary, sources: checked.sources.map((s) => s.url), usd: r.usage.costUsd.toFixed(4) }));
      } else {
        const { error } = await db.from('court_briefs').upsert({
          court_id: court.id, researched_on: today, state: checked.state, summary: checked.summary,
          sources: checked.sources, paume_ratings: court.paumeRatings, paume_checkins_90d: court.checkins90d,
          model: MODEL, run_id: runId,
        }, { onConflict: 'court_id,researched_on' });
        if (error) throw new Error(`write: ${error.message}`);
      }
    } catch (e) {
      totals.failed++;
      console.error(`failed ${court.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (++done % 25 === 0) {
      console.log(`${done}/${plan.length} done, $${totals.costUsd.toFixed(2)}`);
      await saveRun(false);
    }
  }
}

try {
  await Promise.all(Array.from({ length: concurrency }, worker));
} catch (e) {
  stoppedReason = `error: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
}
await saveRun(true);

// Keep 12 weeks of history; each court's newest brief stays whatever its age.
if (!dryRun) {
  const cutoff = addDays(today, -KEEP_DAYS);
  const old = briefs.filter((b) => b.researched_on < cutoff && newest.get(b.court_id)?.id !== b.id).map((b) => b.id);
  for (let i = 0; i < old.length; i += 200) {
    const { error } = await db.from('court_briefs').delete().in('id', old.slice(i, i + 200));
    if (error) console.error(`cleanup: ${error.message}`);
  }
  if (old.length) console.log(`removed ${old.length} briefs older than ${KEEP_DAYS} days`);
}

console.log(
  `done: ${totals.published} published, ${totals.thin} thin, ${totals.held} held, ${totals.failed} failed, ` +
    `${totals.webSearches} searches, $${totals.costUsd.toFixed(2)}${stoppedReason ? `, stopped: ${stoppedReason}` : ''}`,
);
if (stoppedReason?.startsWith('error') || (plan.length > 0 && totals.failed === plan.length)) process.exit(1);
