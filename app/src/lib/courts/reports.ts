import { formatDollars } from '@/lib/courts/access';
import { shortDay } from '@/lib/dates';
import { alertModerators } from '@/lib/social/api';
import { getSupabase } from '@/lib/supabase';

/**
 * What players report at a court (docs/specs/court-reports.md, migration
 * 20261228200000_court_reports.sql): one-line tips, one-tap conditions (nets up, clay
 * condition) and crowd prices. Everything is shown as what players say, with how many and how
 * recently, never as Paume's own claim (Rule 2). The server decides who may write and what is
 * visible; the app parses every answer as untrusted.
 */

export const TIP_MAX = 140;

export type CourtTip = {
  id: string;
  body: string;
  /** YYYY-MM, New York. Never a day or a time. */
  month: string;
  /** Only for a signed-in viewer past the Social gate; null otherwise. */
  username: string | null;
};

export type ConditionKind = 'nets' | 'clay';
export type NetsValue = 'up' | 'down';
export type ClayValue = 'good' | 'wet' | 'rough';

export type ConditionSummary = {
  kind: ConditionKind;
  /** Players who answered in the last 24 hours. */
  players: number;
  /** Whole hours since the latest answer, rounded down. */
  hoursAgo: number;
  /** Players per answer. */
  values: Partial<Record<string, number>>;
};

export type CrowdPrice = {
  peak: boolean;
  players: number;
  medianCents: number;
  /** YYYY-MM-DD of the latest session reported. */
  latestOn: string;
};

export type MyTip = {
  id: string;
  body: string;
  state: 'live' | 'held' | 'removed';
  showsFrom: string;
  expiresAt: string;
};

export type MyCourtReports = {
  social: boolean;
  conditionCheckinId: string | null;
  tipCheckinId: string | null;
  priceCheckinId: string | null;
  tip: MyTip | null;
  conditions: Partial<Record<ConditionKind, string>>;
};

export type CourtReports = {
  courtId: string;
  clay: boolean;
  paid: boolean;
  tips: CourtTip[];
  conditions: ConditionSummary[];
  prices: CrowdPrice[];
  /** Null signed out. */
  mine: MyCourtReports | null;
};

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v && v.length <= max ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function parseTip(raw: unknown): CourtTip | null {
  const t = obj(raw);
  if (!t) return null;
  const id = str(t.id, 100);
  const body = str(t.body, TIP_MAX)?.trim();
  const month = typeof t.month === 'string' && ISO_MONTH.test(t.month) ? t.month : null;
  if (!id || !body || !month) return null;
  return { id, body, month, username: str(t.username, 40) };
}

function parseCondition(raw: unknown): ConditionSummary | null {
  const c = obj(raw);
  if (!c || (c.kind !== 'nets' && c.kind !== 'clay')) return null;
  const players = count(c.players);
  const values: Partial<Record<string, number>> = {};
  const allowed = c.kind === 'nets' ? ['up', 'down'] : ['good', 'wet', 'rough'];
  for (const [k, v] of Object.entries(obj(c.values) ?? {})) if (allowed.includes(k) && count(v)) values[k] = count(v);
  if (!players || !Object.keys(values).length) return null;
  const hours = typeof c.hours_ago === 'number' && c.hours_ago >= 0 ? Math.floor(c.hours_ago) : 0;
  return { kind: c.kind, players, hoursAgo: Math.min(hours, 24), values };
}

function parsePrice(raw: unknown): CrowdPrice | null {
  const p = obj(raw);
  if (!p || typeof p.peak !== 'boolean') return null;
  const players = count(p.players);
  const medianCents = count(p.median_cents);
  const latestOn = typeof p.latest_on === 'string' && shortDay(p.latest_on) ? p.latest_on : null;
  // Three players at least, as the server promises; anything less is not shown.
  if (players < 3 || !medianCents || !latestOn) return null;
  return { peak: p.peak, players, medianCents, latestOn };
}

function parseMine(raw: unknown): MyCourtReports | null {
  const m = obj(raw);
  if (!m) return null;
  const t = obj(m.tip);
  const tipState = t?.state === 'live' || t?.state === 'held' || t?.state === 'removed' ? t.state : null;
  const tip: MyTip | null =
    t && tipState && str(t.id, 100) && str(t.body, TIP_MAX) && str(t.shows_from) && str(t.expires_at)
      ? {
          id: t.id as string,
          body: t.body as string,
          state: tipState,
          showsFrom: t.shows_from as string,
          expiresAt: t.expires_at as string,
        }
      : null;
  const conditions: Partial<Record<ConditionKind, string>> = {};
  const cm = obj(m.conditions) ?? {};
  if (cm.nets === 'up' || cm.nets === 'down') conditions.nets = cm.nets;
  if (cm.clay === 'good' || cm.clay === 'wet' || cm.clay === 'rough') conditions.clay = cm.clay;
  return {
    social: m.social === true,
    conditionCheckinId: str(m.condition_checkin_id, 100),
    tipCheckinId: str(m.tip_checkin_id, 100),
    priceCheckinId: str(m.price_checkin_id, 100),
    tip,
    conditions,
  };
}

/** Maps the `court_reports` answer. Null for anything malformed or a court that takes no reports. */
export function parseCourtReports(raw: unknown): CourtReports | null {
  const r = obj(raw);
  const courtId = r ? str(r.court_id, 100) : null;
  if (!r || !courtId) return null;
  const list = <T>(v: unknown, f: (x: unknown) => T | null): T[] =>
    (Array.isArray(v) ? v : []).map(f).filter((x): x is T => x !== null);
  return {
    courtId,
    clay: r.clay === true,
    paid: r.paid === true,
    tips: list(r.tips, parseTip).slice(0, 20),
    conditions: list(r.conditions, parseCondition),
    prices: list(r.prices, parsePrice),
    mine: parseMine(r.mine),
  };
}

// Copy -------------------------------------------------------------------------------------

/** "under an hour ago", "1 hour ago", "3 hours ago". */
export function hoursAgoLabel(hours: number): string {
  if (hours < 1) return 'under an hour ago';
  return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
}

const players = (n: number) => (n === 1 ? '1 player' : `${n} players`);

const VALUE_WORDS: Record<string, string> = {
  up: 'up',
  down: 'down',
  good: 'good',
  wet: 'wet',
  rough: 'rough',
};

/**
 * One line per condition, as what players say: "Nets up, say 2 players, 3 hours ago". With
 * mixed answers: "Nets: 2 say up, 1 says down, latest 3 hours ago". Never stated as fact.
 */
export function conditionLine(c: ConditionSummary): string {
  const subject = c.kind === 'nets' ? 'Nets' : 'Clay';
  const entries = Object.entries(c.values)
    .filter((e): e is [string, number] => typeof e[1] === 'number')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const when = hoursAgoLabel(c.hoursAgo);
  if (entries.length === 1) {
    const [value, n] = entries[0];
    return `${subject} ${VALUE_WORDS[value]}, ${n === 1 ? 'says' : 'say'} ${players(n)}, ${when}`;
  }
  const parts = entries.map(([value, n]) => `${n} ${n === 1 ? 'says' : 'say'} ${VALUE_WORDS[value]}`);
  return `${subject}: ${parts.join(', ')}, latest ${when}`;
}

/** "Dec 2026" from YYYY-MM. */
export function monthLabel(month: string): string {
  const day = shortDay(`${month}-01`, new Date(0));
  return day ? day.replace(/ 1, /, ' ') : month;
}

/** "cr_ann, Dec 2026", or "A player, Dec 2026" when the name is not shown. */
export function tipByline(t: Pick<CourtTip, 'username' | 'month'>): string {
  return `${t.username ?? 'A player'}, ${monthLabel(t.month)}`;
}

/**
 * "Players report paying $95 an hour at peak times (median of 5, latest Dec 14)". Never
 * a price list: the venue's own prices sit above, and this sits beside them.
 */
export function crowdPriceLine(p: CrowdPrice, now: Date = new Date()): string {
  const when = p.peak ? 'at peak times' : 'off peak';
  const day = shortDay(p.latestOn, now);
  return `Players report paying ${formatDollars(p.medianCents)} an hour ${when} (median of ${p.players}${day ? `, latest ${day}` : ''})`;
}

/** What the author sees under their own tip. */
export function myTipNote(t: MyTip, now: Date = new Date()): string {
  if (t.state === 'held') return 'Only you see this. A moderator is reviewing it.';
  if (t.state === 'removed') return 'A moderator took this down. Only you see it.';
  const shows = Date.parse(t.showsFrom);
  if (!Number.isNaN(shows) && shows > now.getTime()) {
    const d = new Date(shows);
    const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    return `Others see it from ${day}, so it never says you are here now. It stays up for 60 days.`;
  }
  return 'Others see this with your username and the month. It stays up for 60 days.';
}

// NYC 311 ----------------------------------------------------------------------------------

/**
 * NYC 311's "Park Maintenance Complaint" page, which covers playing fields and courts
 * (checked 2026-12-16). Paume only opens it; nothing about the player or court is sent.
 */
export const NYC_311_PARKS_URL = 'https://portal.311.nyc.gov/article/?kanumber=KA-01060';

/** Parks courts get the 311 link: the city maintains them. */
export const shows311 = (c: { sourceName: string }) => c.sourceName === 'nyc_parks';

// Calls ------------------------------------------------------------------------------------

/** Server messages are written for players; anything else becomes a plain retry line. */
export function reportError(message: string | undefined): string {
  if (!message) return 'That did not go through. Check your connection and try again.';
  if (/18\+ and accepted terms|social needs/i.test(message)) return 'Tips need Friends set up: a confirmed age of 18 or over and the community terms.';
  if (/sign in/i.test(message)) return 'Sign in to report.';
  if (/^[A-Z][^\n]{4,160}[.]$/.test(message) && !/violates|constraint|function|relation|column/i.test(message)) return message;
  return 'That did not go through. Check your connection and try again.';
}

function db() {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Reports need an account.');
  return supabase;
}

/** Everything the court page shows from players, in one call. Null without a backend or on failure. */
export async function loadCourtReports(courtId: string): Promise<CourtReports | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('court_reports', { p_court_id: courtId });
  if (error) return null;
  const r = parseCourtReports(data);
  return r && r.courtId === courtId ? r : null;
}

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(reportError(error.message));
  return data;
}

export async function postTip(checkinId: string, body: string): Promise<{ state: 'live' | 'held' }> {
  const data = obj(await call('post_court_tip', { p_checkin_id: checkinId, p_body: body }));
  return { state: data?.state === 'held' ? 'held' : 'live' };
}

export async function deleteTip(tipId: string): Promise<void> {
  await call('delete_court_tip', { p_tip_id: tipId });
}

export async function reportCondition(checkinId: string, kind: ConditionKind, value: string): Promise<void> {
  await call('report_court_condition', { p_checkin_id: checkinId, p_kind: kind, p_value: value });
}

export async function reportPrice(checkinId: string, amountCents: number, peak: boolean): Promise<void> {
  await call('report_court_price', { p_checkin_id: checkinId, p_amount_cents: amountCents, p_peak: peak });
}

/** Whole or cents dollars typed by a player, as cents; null when not a price from $5 to $500. */
export function parseDollars(text: string): number | null {
  const m = /^\s*\$?\s*(\d{1,3})(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0);
  return cents >= 500 && cents <= 50000 ? cents : null;
}

export const TIP_REPORT_REASONS = [
  { value: 'inaccurate', label: 'Wrong or out of date' },
  { value: 'child_safety', label: 'Involves someone under 18' },
  { value: 'privacy', label: 'Names or exposes a person' },
  { value: 'stalking', label: 'Following me or sharing where I am' },
  { value: 'harassment', label: 'Threats, harassment or bullying' },
  { value: 'hate', label: 'Hate or abuse' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'other', label: 'Something else' },
] as const;
export type TipReportReason = (typeof TIP_REPORT_REASONS)[number]['value'];

/** Reports a tip as the signed-in player, then nudges moderators. */
export async function reportTip(tipId: string, reason: TipReportReason): Promise<void> {
  const { error } = await db().rpc('report_content', { p_kind: 'tip', p_target: tipId, p_reason: reason });
  if (error) {
    if (/too many report/.test(error.message))
      throw new Error('You have sent a lot of reports today. Email hello@playpaume.com if it is urgent.');
    throw new Error('That did not go through. Check your connection and try again.');
  }
  alertModerators();
}
