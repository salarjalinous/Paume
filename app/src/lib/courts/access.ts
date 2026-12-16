import type { Court, CourtAccess } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/**
 * Who can play at a court and what it costs (docs/specs/court-access.md). Prices are
 * published facts read on the venue's own pages or NYC Parks, each with its source and the
 * date it was checked; the court page always says where they came from and when.
 */

export type PriceKind = 'permit' | 'court_time' | 'contract' | 'membership' | 'initiation' | 'guest_fee' | 'other';
export type PriceUnit = 'hour' | 'visit' | 'month' | 'season' | 'year' | 'one_time';

export type CourtPrice = {
  kind: PriceKind;
  label: string;
  amountCents: number;
  maxCents: number | null;
  unit: PriceUnit;
  note: string | null;
  /** Where to buy or book this. */
  url: string | null;
  sourceUrl: string;
  /** ISO date. */
  checkedOn: string;
};

export type CourtAccessInfo = {
  operator: string | null;
  address: string | null;
  websiteUrl: string | null;
  accessNote: string | null;
  checkedOn: string | null;
  prices: CourtPrice[];
};

export const EMPTY_ACCESS: CourtAccessInfo = {
  operator: null,
  address: null,
  websiteUrl: null,
  accessNote: null,
  checkedOn: null,
  prices: [],
};

/** Server row: courts columns plus embedded court_prices (supabase/migrations/*_court_access.sql). */
export type CourtAccessRow = {
  operator?: string | null;
  address?: string | null;
  website_url?: string | null;
  access_note?: string | null;
  access_checked_on?: string | null;
  court_prices?: CourtPriceRow[] | null;
};

export type CourtPriceRow = {
  position?: number;
  kind?: string;
  label?: string;
  amount_cents?: number;
  max_cents?: number | null;
  unit?: string;
  note?: string | null;
  url?: string | null;
  source_url?: string;
  checked_on?: string;
};

const KINDS: readonly PriceKind[] = ['permit', 'court_time', 'contract', 'membership', 'initiation', 'guest_fee', 'other'];
const UNITS: readonly PriceUnit[] = ['hour', 'visit', 'month', 'season', 'year', 'one_time'];

/** Only https links are ever opened. */
export const httpsOrNull = (u: unknown): string | null =>
  typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s]+$/.test(u) ? u : null;

const text = (t: unknown): string | null => (typeof t === 'string' && t.trim() ? t.trim() : null);

/** Maps the server row to what the court page renders. Malformed prices are left out. */
export function toCourtAccess(row: CourtAccessRow | null | undefined): CourtAccessInfo | null {
  if (!row) return null;
  const prices = [...(row.court_prices ?? [])]
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .flatMap((p): CourtPrice[] => {
      const sourceUrl = httpsOrNull(p.source_url);
      const label = text(p.label);
      if (
        !sourceUrl ||
        !label ||
        !KINDS.includes(p.kind as PriceKind) ||
        !UNITS.includes(p.unit as PriceUnit) ||
        typeof p.amount_cents !== 'number' ||
        p.amount_cents < 0 ||
        typeof p.checked_on !== 'string'
      ) {
        return [];
      }
      const max = typeof p.max_cents === 'number' && p.max_cents > p.amount_cents ? p.max_cents : null;
      return [
        {
          kind: p.kind as PriceKind,
          label,
          amountCents: p.amount_cents,
          maxCents: max,
          unit: p.unit as PriceUnit,
          note: text(p.note),
          url: httpsOrNull(p.url),
          sourceUrl,
          checkedOn: p.checked_on,
        },
      ];
    });
  return {
    operator: text(row.operator),
    address: text(row.address),
    websiteUrl: httpsOrNull(row.website_url),
    accessNote: text(row.access_note),
    checkedOn: typeof row.access_checked_on === 'string' ? row.access_checked_on : null,
    prices,
  };
}

const ACCESS_SELECT =
  'operator, address, website_url, access_note, access_checked_on, ' +
  'court_prices(position, kind, label, amount_cents, max_cents, unit, note, url, source_url, checked_on)';

/**
 * Loads who can play and what it costs for one court, in one request. Works signed out: the
 * columns are public, and RLS returns nothing for courts clients may not read (Rule 1).
 * Returns null without a backend or when the call fails; the page then shows the access
 * line it already has.
 */
export async function loadCourtAccess(courtId: string): Promise<CourtAccessInfo | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.from('courts').select(ACCESS_SELECT).eq('id', courtId).maybeSingle();
  if (error) return null;
  return toCourtAccess(data as CourtAccessRow | null);
}

// Copy -----------------------------------------------------------------------------

const PARKS = 'NYC Parks';

/**
 * True when a members club also sells court time to non-members (SPORTIME's associates):
 * a court-time price whose label is not for members.
 */
export function sellsNonMemberCourtTime(prices: readonly Pick<CourtPrice, 'kind' | 'label'>[]): boolean {
  return prices.some((p) => p.kind === 'court_time' && !/^members?\b/i.test(p.label));
}

/**
 * The first line of "Who can play": the rule a player needs before going. A members club
 * that also sells non-members court time says so, so the headline never contradicts the
 * note under it.
 */
export function accessHeadline(
  c: Pick<Court, 'access'>,
  operator: string | null,
  prices: readonly Pick<CourtPrice, 'kind' | 'label'>[] = [],
): string {
  const headlines: Record<CourtAccess, string> = {
    public: 'Free and open to everyone',
    permit: operator === PARKS ? 'NYC Parks permit needed in season' : 'Permit needed',
    pay_and_play: 'Anyone can book and pay',
    members: sellsNonMemberCourtTime(prices)
      ? 'Members first. Non-members can book some court time'
      : 'Members and their guests',
    school: 'School courts, public hours vary',
    private: 'Private',
    unknown: 'Access not confirmed yet',
  };
  return headlines[c.access];
}

const UNIT_WORDS: Record<PriceUnit, string> = {
  hour: 'an hour',
  visit: 'a visit',
  month: 'a month',
  season: 'a season',
  year: 'a year',
  one_time: 'one time',
};

/** "$100", "$44.10", "$2,370". */
export function formatDollars(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

/** The figure and its unit apart, for the price panel: { amount: "$79 to $263", unit: "an hour" }. */
export function priceParts(p: Pick<CourtPrice, 'amountCents' | 'maxCents' | 'unit'>): { amount: string; unit: string } {
  const amount = p.maxCents ? `${formatDollars(p.amountCents)} to ${formatDollars(p.maxCents)}` : formatDollars(p.amountCents);
  return { amount, unit: UNIT_WORDS[p.unit] };
}

/** "$100 a season", "$79 to $263 an hour", "$750 one time". */
export function formatPrice(p: Pick<CourtPrice, 'amountCents' | 'maxCents' | 'unit'>): string {
  const { amount, unit } = priceParts(p);
  return `${amount} ${unit}`;
}

const LINK_LABELS: Record<PriceKind, string> = {
  permit: 'Buy a permit',
  court_time: 'Reserve a court',
  contract: 'Ask about a seasonal court',
  membership: 'Membership details',
  initiation: 'Membership details',
  guest_fee: 'Guest rules',
  other: 'Details',
};

export type AccessLink = { label: string; url: string };

/**
 * What the venue's own link is called. At a members club it is the way in, so it says
 * "Membership", never "Book a court", unless the club sells non-members court time.
 */
export function bookingLinkLabel(
  c: Partial<Pick<Court, 'access'>>,
  prices: readonly Pick<CourtPrice, 'kind' | 'label'>[] = [],
): string {
  return c.access === 'members' && !sellsNonMemberCourtTime(prices) ? 'Membership' : 'Book a court';
}

/**
 * The links under "Who can play", most useful first: book (or membership at a members club),
 * buy a permit or reserve, then the venue's website. One link per address.
 */
export function accessLinks(
  c: Pick<Court, 'bookingUrl'> & Partial<Pick<Court, 'access'>>,
  info: Pick<CourtAccessInfo, 'websiteUrl' | 'prices'>,
): AccessLink[] {
  const links: AccessLink[] = [];
  const add = (label: string, url: string | null) => {
    if (url && !links.some((l) => l.url === url || l.label === label)) links.push({ label, url });
  };
  add(bookingLinkLabel(c, info.prices), httpsOrNull(c.bookingUrl));
  for (const p of info.prices) add(LINK_LABELS[p.kind], p.url);
  add('Venue website', info.websiteUrl);
  return links;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "December 15, 2026" from an ISO date, without time zone drift. */
export function formatCheckedOn(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return y && m && d ? `${MONTHS[m - 1]} ${d}, ${y}` : iso;
}

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\.|^prd2\./, '');
  } catch {
    return null;
  }
};

/**
 * Where the prices came from and when: "Prices from nycgovparks.org, checked December 15,
 * 2026. Confirm with the venue before you go." Null when there are no prices.
 */
export function pricesSourceLine(prices: CourtPrice[]): string | null {
  if (!prices.length) return null;
  const hosts = [...new Set(prices.map((p) => host(p.sourceUrl)).filter(Boolean))];
  const latest = prices.map((p) => p.checkedOn).sort().at(-1)!;
  const from = hosts.length === 1 ? hosts[0] : "the venue's own pages";
  return `Prices from ${from}, checked ${formatCheckedOn(latest)}. Confirm with the venue before you go.`;
}
