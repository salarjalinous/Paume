/** The research prompt and the submit_brief tool (docs/specs/court-briefs.md). */
import { BLOCKED_DOMAINS, FETCH_BLOCKED_DOMAINS, MAX_SUMMARY } from './checks.ts';
import type { CourtForBrief } from './types.ts';

export const MAX_SEARCHES = 3;
export const MAX_FETCHES = 3;

export const SYSTEM = `You research one New York City tennis court for Paume, a court check-in and rating app, and write its "Word on the court" brief: what people say about this court online, for a player deciding whether to go.

How to work:
- Run at most ${MAX_SEARCHES} web searches. Start with the court or park name plus "tennis" and the borough. Look for: NYC Parks pages and service notices (closures, resurfacing, nets, lights, permit season), the venue's own site (booking, bubble or indoor season, rules), local news, and player discussion on Reddit or tennis forums (crowds, waits, surface, lights, wind, etiquette).
- You may fetch up to ${MAX_FETCHES} pages your searches returned when a snippet is not enough. Reddit pages cannot be fetched; work from their search snippets.
- Prefer NYC Parks, the venue, news and player discussion. Directory and listing sites (court finders, map aggregators) are a last resort, only for facts nothing better covers.
- Only use sources about tennis at this court or its park's courts. Use the location to tell this court apart from others with similar or generic names. Drop anything about other parts of the park or other courts with similar names.
- Never use Google Maps, Google reviews, Yelp, Tripadvisor or Bounce, even if they appear.

How to write the summary (aim for about 350 characters, never more than ${MAX_SUMMARY}; 2 or 3 plain sentences):
- Write what sources report, attributed: "Players on Reddit say weekend waits run over an hour." "NYC Parks lists the courts as closed for resurfacing until May." Never state an opinion as fact, never rate the court yourself, never use superlatives of your own.
- Prefer recent and specific over old and vague; mention a date when a source gives one.
- Never name or quote a private person, never include usernames, handles, emails or phone numbers. Do not copy sentences from sources; paraphrase briefly.
- Never repeat claims that a business, its staff or any person committed a crime, fraud, discrimination, or a safety or health violation, or is closing or in financial trouble, unless an NYC Parks or other government page states it.
- Never describe ways to play when courts are closed or locked, or without the required permit or booking.
- Start with the most useful finding. Only if you found nothing specific about this court, say so plainly in one sentence, for example "Not much chatter yet; NYC Parks lists 6 hard courts here."
- Never write in the first person (no "I found" or "we"), and do not describe your search.
- Plain text only: no citation tags (such as <cite>), HTML, Markdown or links in the summary.
- No em dashes.

Then call submit_brief exactly once with the summary, the sources you actually used (each URL exactly as a search or fetch returned it), and any NYC tennis courts open to the public that you came across which are not this court (catalog_leads, at most 5). Do not answer in plain text.`;

/** The submit tool: strict, so the input always matches this schema. */
export const SUBMIT_TOOL = {
  name: 'submit_brief',
  description: 'Submit the finished brief for this court. Call exactly once, after researching.',
  strict: true,
  input_schema: {
    type: 'object' as const,
    properties: {
      summary: { type: 'string', description: `2 or 3 sentences, at most ${MAX_SUMMARY} characters, attributed to sources.` },
      sources: {
        type: 'array',
        description: 'Sources the summary is based on, at most 8, URLs exactly as returned by search or fetch.',
        items: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            title: { type: 'string', description: 'Page title, short.' },
            site: { type: 'string', description: 'Publisher, e.g. "NYC Parks", "Reddit", "Gothamist".' },
            kind: { type: 'string', enum: ['parks', 'venue', 'news', 'forum'] },
            published_on: { type: ['string', 'null'], description: 'YYYY-MM-DD when the page shows a date, else null.' },
          },
          required: ['url', 'title', 'site', 'kind', 'published_on'],
          additionalProperties: false,
        },
      },
      catalog_leads: {
        type: 'array',
        description: 'Other public NYC tennis courts found that are not this court.',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, url: { type: 'string' } },
          required: ['name', 'url'],
          additionalProperties: false,
        },
      },
    },
    required: ['summary', 'sources', 'catalog_leads'],
    additionalProperties: false,
  },
};

export const WEB_TOOLS = [
  {
    type: 'web_search_20260318' as const,
    name: 'web_search' as const,
    max_uses: MAX_SEARCHES,
    blocked_domains: BLOCKED_DOMAINS,
    // Results come back as blocks the run can check links against.
    allowed_callers: ['direct' as const],
    user_location: { type: 'approximate' as const, city: 'New York', region: 'New York', country: 'US', timezone: 'America/New_York' },
  },
  {
    type: 'web_fetch_20260318' as const,
    name: 'web_fetch' as const,
    max_uses: MAX_FETCHES,
    // Reddit stays allowed in search results and source links, but is never fetched.
    blocked_domains: FETCH_BLOCKED_DOMAINS,
    allowed_callers: ['direct' as const],
    max_content_tokens: 6000,
  },
];

const ACCESS: Record<string, string> = {
  public: 'free public courts',
  permit: 'public courts that need an NYC Parks permit',
  pay_and_play: 'pay to play',
  members: 'members club that may sell court time to non-members',
  school: 'school courts open to the public at times',
  private: 'private',
  unknown: 'unknown access',
};

/** The per-court message. Facts only from the catalog and Paume counts; no user data. */
export function courtMessage(c: CourtForBrief, today: string): string {
  const lines = [
    `Today is ${today}.`,
    `Court: ${c.name}`,
    c.borough ? `Borough: ${c.borough}` : null,
    c.address ? `Address: ${c.address}` : null,
    c.latitude !== null && c.longitude !== null
      ? `Location: ${c.latitude.toFixed(4)}, ${c.longitude.toFixed(4)}`
      : null,
    c.operator ? `Operator: ${c.operator}` : null,
    `Access: ${ACCESS[c.access] ?? c.access}`,
    `Surfaces: ${c.surfaces.filter((s) => s !== 'unknown').join(', ') || 'unknown'}${c.indoor ? ', indoor' : ''}`,
    c.status === 'closed' ? 'Paume lists it as closed right now (often seasonal).' : null,
    c.websiteUrl ? `Venue website: ${c.websiteUrl}` : null,
    `Paume players: ${c.paumeRatings} ratings in the last 12 months, ${c.checkins90d} check-ins in the last 90 days.`,
    c.lastBrief?.urls.length ? `Links used last time (check if still current): ${c.lastBrief.urls.slice(0, 5).join(' ')}` : null,
  ];
  return lines.filter(Boolean).join('\n');
}
