import { shortDay } from '@/lib/dates';
import { alertModerators, friendlyError } from '@/lib/social/api';
import { getSupabase } from '@/lib/supabase';

/**
 * "Word on the court": the newest weekly brief for a court (supabase/migrations/
 * 20261222000000_court_briefs.sql). A brief is a short summary of what public pages and
 * Paume players say, with its sources and the day it was researched. The app shows it as
 * reports from those sources, never as Paume's own claim (Rule 2). Held briefs never reach
 * the client (RLS), and the app parses every row as untrusted.
 */

export type BriefSourceKind = 'parks' | 'venue' | 'news' | 'forum' | 'paume';

export type BriefSource = {
  url: string;
  title: string;
  site: string;
  kind: BriefSourceKind;
  /** YYYY-MM-DD, when the page carries a date. */
  publishedOn: string | null;
};

export type CourtBrief = {
  id: string;
  courtId: string;
  /** New York calendar date of the research, YYYY-MM-DD. */
  researchedOn: string;
  state: 'published' | 'thin';
  summary: string;
  sources: BriefSource[];
  paumeRatings: number;
  paumeCheckins90d: number;
};

/** The most sources a brief shows; the server allows no more. */
export const MAX_BRIEF_SOURCES = 8;
const MAX_SUMMARY = 500;

const KINDS: readonly BriefSourceKind[] = ['parks', 'venue', 'news', 'forum', 'paume'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
// Their terms keep Google, Yelp and Tripadvisor content out of briefs, whatever the server sent.
const BANNED_HOST = /(^|\.)(google\.[a-z.]+|goo\.gl|yelp\.[a-z.]+|tripadvisor\.[a-z.]+)$/i;

/** The host of an https url, lowercased, without user info or port; null for anything else. */
function httpsHost(u: string): string | null {
  const m = /^https:\/\/([^/?#\s]+)(?:[/?#]\S*)?$/i.exec(u);
  if (!m) return null;
  const host = m[1].split('@').pop()!.replace(/:\d*$/, '').toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

/** Only https links that are not Google, Yelp or Tripadvisor. */
export function allowedSourceUrl(u: unknown): string | null {
  if (typeof u !== 'string' || u.length > 2000) return null;
  const host = httpsHost(u);
  return host && !BANNED_HOST.test(host) ? u : null;
}

const text = (t: unknown, max: number): string | null => {
  if (typeof t !== 'string') return null;
  const s = t.trim();
  return s && s.length <= max ? s : null;
};

// Any HTML-like tag, such as a web search citation (<cite index="20-10">). A lone "<" stays.
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi;

/**
 * A summary as plain text: tags go, their words stay. The server strips them and refuses
 * them now; this keeps a brief stored before that, or cached on the phone, readable.
 */
export function plainSummary(t: string): string {
  return t.replace(TAG, '').replace(/\s+/g, ' ').trim();
}

const count = (n: unknown): number => (typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0);

function parseSource(raw: unknown): BriefSource | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const url = allowedSourceUrl(s.url);
  const title = text(s.title, 200);
  const site = text(s.site, 80);
  if (!url || !title || !site || !KINDS.includes(s.kind as BriefSourceKind)) return null;
  const date = typeof s.published_on === 'string' && shortDay(s.published_on) ? s.published_on : null;
  return { url, title, site, kind: s.kind as BriefSourceKind, publishedOn: date };
}

/**
 * Maps a `court_briefs` row to what the court page renders. Null for anything malformed
 * (no id, a bad date, an unknown or held state, no summary). Bad sources are dropped one by
 * one, and at most eight are kept.
 */
export function parseBrief(raw: unknown): CourtBrief | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = text(r.id, 100);
  const courtId = text(r.court_id, 100);
  const typed = text(r.summary, MAX_SUMMARY);
  const summary = typed ? plainSummary(typed) : null;
  const researchedOn = typeof r.researched_on === 'string' ? r.researched_on : '';
  if (!id || !courtId || !summary || !ISO_DAY.test(researchedOn) || !shortDay(researchedOn)) return null;
  if (r.state !== 'published' && r.state !== 'thin') return null;
  const sources = (Array.isArray(r.sources) ? r.sources : [])
    .map(parseSource)
    .filter((s): s is BriefSource => s !== null)
    .slice(0, MAX_BRIEF_SOURCES);
  return {
    id,
    courtId,
    researchedOn,
    state: r.state,
    summary,
    sources,
    paumeRatings: count(r.paume_ratings),
    paumeCheckins90d: count(r.paume_checkins_90d),
  };
}

/** Sources other than Paume's own counts. */
export const outsideSources = (b: Pick<CourtBrief, 'sources'>) => b.sources.filter((s) => s.kind !== 'paume');

/**
 * The line under the brief: it is labeled as AI, where it came from, when, and that it can
 * be wrong. "Summarized by AI from 5 sources, researched Dec 15. May be wrong or out of
 * date.", "... from 1 source, ...", or "... from Paume players, ..." with no outside sources.
 */
export function briefCredit(b: Pick<CourtBrief, 'sources' | 'researchedOn'>, now: Date = new Date()): string {
  const n = outsideSources(b).length;
  const from = n === 0 ? 'Paume players' : `${n} ${n === 1 ? 'source' : 'sources'}`;
  const day = shortDay(b.researchedOn, now);
  const head = `Summarized by AI from ${from}`;
  return `${day ? `${head}, researched ${day}` : head}. ${BRIEF_CAVEAT}`;
}

/** Said under every AI brief (counsel review, 2026-12-16). */
export const BRIEF_CAVEAT = 'May be wrong or out of date.';

/** "NYC Parks, Nov 3", or just the site when the page has no date. */
export function sourceLabel(s: Pick<BriefSource, 'site' | 'publishedOn'>, now: Date = new Date()): string {
  const day = s.publishedOn ? shortDay(s.publishedOn, now) : null;
  return day ? `${s.site}, ${day}` : s.site;
}

export const THIN_LINE = 'Not much chatter yet.';

/** A thin brief's summary is worth showing only when it says more than "Not much chatter yet." */
export function thinSaysMore(summary: string): boolean {
  const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return plain(summary) !== '' && plain(summary) !== plain(THIN_LINE);
}

const BRIEF_SELECT =
  'id, court_id, researched_on, state, summary, sources, source_count, paume_ratings, paume_checkins_90d';

/**
 * The newest brief for a court, in one request. Works signed out: RLS returns only briefs
 * that are not held, on courts clients may read (Rules 1 and 4). Null without a backend,
 * when the call fails, or when there is no brief; the page then shows nothing.
 */
export async function loadCourtBrief(courtId: string): Promise<CourtBrief | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('court_briefs')
    .select(BRIEF_SELECT)
    .eq('court_id', courtId)
    .order('researched_on', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  const brief = parseBrief(data);
  return brief && brief.courtId === courtId ? brief : null;
}

// Reports --------------------------------------------------------------------------

/** The reasons `report_content` accepts for a brief, in the order the sheet lists them. */
export const BRIEF_REPORT_REASONS = [
  { value: 'inaccurate', label: 'Wrong or out of date' },
  { value: 'privacy', label: 'Names or exposes a person' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate or abuse' },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'other', label: 'Something else' },
] as const;
export type BriefReportReason = (typeof BRIEF_REPORT_REASONS)[number]['value'];

/** Reports a brief as the signed-in player, then nudges moderators. Throws a friendly message. */
export async function reportBrief(briefId: string, reason: BriefReportReason): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Reporting needs an account.');
  const { error } = await supabase.rpc('report_content', { p_kind: 'brief', p_target: briefId, p_reason: reason });
  if (error) throw new Error(friendlyError(error.message));
  alertModerators();
}
