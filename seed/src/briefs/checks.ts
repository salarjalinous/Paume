/**
 * The run's checks on every model answer before anything is written
 * (docs/specs/court-briefs.md, How the weekly run works). Code, not the model, decides:
 * a brief that fails is saved as `held` and never shown.
 *
 * - Every link must be one this answer's own web search or fetch returned: no invented links.
 * - Links are https and never Google, Yelp or Tripadvisor (their terms; the same rule is
 *   a check constraint in the database).
 * - The summary is short plain text (citation tags like `<cite index="20-10">` are dropped,
 *   their words kept) and carries no usernames, emails, phone numbers or handles.
 * - Nothing that rewards breaking venue rules, like getting in after hours (Rule 4).
 */
import type { BriefSource, CatalogLead, CheckedBrief, ModelBrief, SourceKind } from './types.ts';

export const MAX_SOURCES = 8;
export const MAX_SUMMARY = 500;
export const MAX_LEADS = 20;
export const THIN_TEXT = 'Not much chatter yet.';

const KINDS: readonly SourceKind[] = ['parks', 'venue', 'news', 'forum'];
const BLOCKED_HOST = /^([a-z0-9-]+\.)*(google\.[a-z.]+|goo\.gl|yelp\.[a-z.]+|tripadvisor\.[a-z.]+)$/i;

/** Domains the search and fetch tools must never return (Google, Yelp, Tripadvisor, Bounce). */
export const BLOCKED_DOMAINS = [
  'google.com',
  'maps.google.com',
  'goo.gl',
  'yelp.com',
  'tripadvisor.com',
  'bounce.game',
  'playbounce.com',
];

const PERSONAL: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, 'email address'],
  [/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/, 'phone number'],
  [/(^|[\s(])\/?u\/[A-Za-z0-9_-]{3,}/, 'Reddit username'],
  [/(^|[\s(])@[A-Za-z0-9_]{2,}/, 'handle'],
];

const RULE_BREAKING =
  /\b(after[- ]hours|after (the )?park closes|when (it'?s|they'?re) (locked|closed)|hop(ping)? (over )?the fence|climb(ing)? (over )?the (fence|gate)|sneak(ing)? in|without a permit (and|but) no one checks)\b/i;

/** A URL in a comparable form: https, lowercase host, no fragment, no trailing slash. */
export function normalizeUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  const s = u.toString();
  return s.endsWith('/') ? s.slice(0, -1) : s;
}

export function blockedUrl(url: string): boolean {
  try {
    return BLOCKED_HOST.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

type Block = { type: string; content?: unknown; url?: unknown };

/** Every URL a response's web search and web fetch results returned, normalized. */
export function seenUrls(content: readonly Block[]): Set<string> {
  const seen = new Set<string>();
  const add = (u: unknown) => {
    const n = typeof u === 'string' ? normalizeUrl(u) : null;
    if (n) seen.add(n);
  };
  for (const b of content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content as Block[]) if (r?.type === 'web_search_result') add(r.url);
    }
    if (b.type === 'web_fetch_tool_result' && b.content && typeof b.content === 'object') {
      const r = b.content as Block;
      if (r.type === 'web_fetch_result') add(r.url);
    }
  }
  return seen;
}

// Any HTML-like tag: `<cite index="20-10">`, `</cite>`, `<br/>`. A lone "<" in prose is left alone.
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi;

/**
 * The summary as plain text. Answers that lean on web search results can wrap quoted words
 * in citation tags (`<cite index="20-10">registered members can book</cite>`); the app shows
 * text as typed, so the tags go and the words stay. Whitespace collapses to single spaces.
 */
export function plainText(s: string): string {
  return s.replace(TAG, '').replace(/\s+/g, ' ').trim();
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '.';
}

function isoDate(s: string | null | undefined): string | undefined {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? undefined : s;
}

/**
 * Checks one answer. `paumeRatings` decides thin versus published together with the
 * outside sources: fewer than 2 sources and fewer than 3 Paume ratings is thin.
 */
export function checkBrief(model: ModelBrief, seen: ReadonlySet<string>, paumeRatings: number): CheckedBrief {
  const problems: string[] = [];
  const sources: BriefSource[] = [];
  const have = new Set<string>();
  for (const s of model.sources ?? []) {
    const url = typeof s?.url === 'string' ? normalizeUrl(s.url) : null;
    // A real but plain-http page cannot be linked from the app: drop it, keep the brief.
    if (!url) continue;
    if (blockedUrl(url)) {
      problems.push(`blocked source: ${url}`);
      continue;
    }
    if (!seen.has(url)) {
      problems.push(`link not returned by this run's search or fetch: ${url}`);
      continue;
    }
    if (have.has(url)) continue;
    const kind = KINDS.includes(s.kind as SourceKind) ? (s.kind as SourceKind) : 'news';
    const title = clip(String(s.title ?? ''), 200);
    const site = clip(String(s.site ?? ''), 80) || new URL(url).hostname.replace(/^www\./, '');
    if (!title) continue;
    have.add(url);
    const published = isoDate(s.published_on);
    sources.push(published ? { url, title, site, kind, published_on: published } : { url, title, site, kind });
    if (sources.length === MAX_SOURCES) break;
  }

  let summary = plainText(String(model.summary ?? ''));
  if (!summary) summary = THIN_TEXT;
  if (summary.length > MAX_SUMMARY) {
    // Keep whole sentences: cut at the last sentence end that fits, else hold.
    const cut = summary.slice(0, MAX_SUMMARY).match(/^.*[.!?](?=\s|$)/s)?.[0];
    if (cut && cut.length >= 80) summary = cut;
    else problems.push(`summary is ${summary.length} characters`);
  }
  for (const [re, what] of PERSONAL) if (re.test(summary)) problems.push(`summary has a ${what}`);
  if (RULE_BREAKING.test(summary)) problems.push('summary rewards breaking venue rules');

  const catalogLeads: CatalogLead[] = [];
  for (const l of model.catalog_leads ?? []) {
    const url = typeof l?.url === 'string' ? normalizeUrl(l.url) : null;
    const name = clip(String(l?.name ?? ''), 120);
    if (url && name && !blockedUrl(url) && seen.has(url)) catalogLeads.push({ name, url });
    if (catalogLeads.length === MAX_LEADS) break;
  }

  // An invented or blocked link means the answer cannot be trusted as a whole.
  const untrusted = problems.length > 0;
  const state = untrusted ? 'held' : sources.length < 2 && paumeRatings < 3 ? 'thin' : 'published';
  return {
    state,
    // A held brief keeps only why it was held (never shown), not text that may name a person.
    summary: untrusted ? clip(`Held: ${problems.join('; ')}`, MAX_SUMMARY) : clip(summary, MAX_SUMMARY),
    sources: untrusted ? [] : sources,
    catalogLeads: untrusted ? [] : catalogLeads,
    problems,
  };
}
