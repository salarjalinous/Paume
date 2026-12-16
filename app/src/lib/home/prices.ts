import {
  formatDollars,
  httpsOrNull,
  toCourtAccess,
  type AccessLink,
  type CourtPrice,
  type CourtPriceRow,
  type PriceUnit,
} from '@/lib/courts/access';
import type { Court } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/**
 * What a court costs, in one plain line for "Play this week" on Home, and where to book.
 * Prices come from `court_prices` (docs/specs/court-access.md): published facts read on
 * the venue's own pages or NYC Parks. Home shows only the cheapest way in as plain text;
 * the court page frames the full list with where each price came from and when.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRICE_SELECT = 'court_id, position, kind, label, amount_cents, max_cents, unit, note, url, source_url, checked_on';

/**
 * Prices of the listed courts in one request, keyed by court id. RLS returns only prices
 * of courts clients may read (Rule 1). An empty map without a backend or on any failure:
 * the rows then show no price line, never a wrong one.
 */
export async function loadCourtPrices(courtIds: readonly string[]): Promise<ReadonlyMap<string, CourtPrice[]>> {
  const ids = [...new Set(courtIds)].filter((id) => UUID.test(id));
  const supabase = getSupabase();
  if (!supabase || !ids.length) return new Map();
  try {
    const { data, error } = await supabase.from('court_prices').select(PRICE_SELECT).in('court_id', ids);
    if (error || !Array.isArray(data)) return new Map();
    const byCourt = new Map<string, CourtPriceRow[]>();
    for (const row of data as (CourtPriceRow & { court_id?: string })[]) {
      if (!row.court_id) continue;
      byCourt.set(row.court_id, [...(byCourt.get(row.court_id) ?? []), row]);
    }
    return new Map(
      [...byCourt].map(([id, rows]) => [id, toCourtAccess({ court_prices: rows })?.prices ?? []] as const),
    );
  } catch {
    return new Map();
  }
}

/** Per hour or per visit: what one session costs. */
const PER_PLAY: readonly PriceUnit[] = ['hour', 'visit'];
const UNIT_WORDS: Record<PriceUnit, string> = {
  hour: 'an hour',
  visit: 'a visit',
  month: 'a month',
  season: 'a season',
  year: 'a year',
  one_time: 'one time',
};

/**
 * True for a price only some players get: members, seniors, juniors, students, guests of a
 * member. "Non-members" and "Associates (non-members)" are for anyone.
 */
export function isRestrictedPrice(p: Pick<CourtPrice, 'label'>): boolean {
  if (/\bnon-?members?\b/i.test(p.label)) return false;
  return /\b(members?|seniors?|62 and up|under 18|juniors?|students?|guest of)\b/i.test(p.label);
}

const lowest = (prices: readonly CourtPrice[]) =>
  [...prices].sort((a, b) => a.amountCents - b.amountCents)[0] ?? null;

/**
 * The cheapest way in for any player, as plain text:
 * - "From $36 an hour" or "$15 a visit": the lowest court-time or single-play price open to
 *   anyone ("From" when there are several such prices or a range);
 * - "Permit $100 a season" when only a season permit is published;
 * - "Membership from $120 a month" at a club that only sells memberships;
 * - "Prices not published yet" at a pay-and-play venue with none on its site.
 * Null for a free public court (its access line already says "Public and free") and when
 * nothing is known. Members, senior and junior rates never set the headline price.
 */
export function cheapestPriceLine(c: Pick<Court, 'access'>, prices: readonly CourtPrice[]): string | null {
  const open = prices.filter((p) => !isRestrictedPrice(p));
  const perPlay = open.filter((p) => (p.kind === 'court_time' || p.kind === 'permit') && PER_PLAY.includes(p.unit));
  const play = lowest(perPlay);
  if (play) {
    if (play.amountCents === 0) return 'Free';
    const from = perPlay.length > 1 || play.maxCents ? 'From ' : '';
    return `${from}${formatDollars(play.amountCents)} ${UNIT_WORDS[play.unit]}`;
  }
  const permit = lowest(open.filter((p) => p.kind === 'permit'));
  if (permit) return `Permit ${formatDollars(permit.amountCents)} ${UNIT_WORDS[permit.unit]}`;
  const memberships = open.filter((p) => p.kind === 'membership');
  if (memberships.length) {
    // Compare like with like: the cheapest monthly plan, else yearly, else whatever is published.
    const order: PriceUnit[] = ['month', 'year', 'season', 'one_time', 'hour', 'visit'];
    const unit = order.find((u) => memberships.some((p) => p.unit === u))!;
    const m = lowest(memberships.filter((p) => p.unit === unit))!;
    return `Membership from ${formatDollars(m.amountCents)} ${UNIT_WORDS[m.unit]}`;
  }
  if (c.access === 'pay_and_play') return 'Prices not published yet';
  return null;
}

/**
 * Where to book from Home: the venue's own booking page, else the reservation page of its
 * cheapest court-time price (NYC Parks online reservations). Members clubs that sell no
 * court time to non-members get no link here: their way in is a membership, on the court
 * page. https only.
 */
export function bookLink(c: Pick<Court, 'access' | 'bookingUrl'>, prices: readonly CourtPrice[]): AccessLink | null {
  const open = prices.filter((p) => !isRestrictedPrice(p));
  const courtTime = open.filter((p) => p.kind === 'court_time');
  if (c.access === 'members' && !courtTime.length) return null;
  const booking = httpsOrNull(c.bookingUrl);
  if (booking) return { label: 'Book a court', url: booking };
  const reserve = [...courtTime].sort((a, b) => a.amountCents - b.amountCents).find((p) => p.url);
  return reserve?.url ? { label: 'Reserve a court', url: reserve.url } : null;
}
