import { formatDollars, formatPrice, type CourtPrice } from '@/lib/courts/access';
import { courtListOpenLine, monthDayLabel, sourceCredit } from '@/lib/courts/describe';
import { NYC_PARKS_SEASON } from '@/lib/courts/season';
import { isVisibleCourt, type Court, type CourtSurface } from '@/lib/courts/types';
import { courtFactsLine, newYorkMonthDay, openness } from '@/lib/home/courts';
import { cheapestPriceLine, isRestrictedPrice } from '@/lib/home/prices';
import { minutesLabel, type CourtHours } from '@/lib/hits/planner';

/**
 * Winter guides (docs/specs/guides.md): short lists built from the live catalog each time
 * they open, so they never go stale the way a hand-typed list does. Pure functions; the
 * screens only render what these return. Every list shows public courts only (Rule 1,
 * filtered again here), one entry per venue, each with its open line and what it costs.
 */

export type GuideId = 'bubbles' | 'cheapest-indoor' | 'lights' | 'clay';

/** Guides in the order Home and the map list show them. */
export const GUIDE_IDS: readonly GuideId[] = ['bubbles', 'cheapest-indoor', 'lights', 'clay'];

export function isGuideId(s: unknown): s is GuideId {
  return typeof s === 'string' && (GUIDE_IDS as readonly string[]).includes(s);
}

/**
 * One court row as the guides read it: catalog facts, its venue, its season, its weekly
 * hours when known, and its published prices. No location: guides never measure distance.
 */
export type GuideCourt = Pick<
  Court,
  | 'id'
  | 'name'
  | 'courtCount'
  | 'surfaces'
  | 'indoor'
  | 'lit'
  | 'access'
  | 'status'
  | 'reviewStatus'
  | 'borough'
  | 'sourceName'
  | 'sourceLicense'
> & {
  seasonOpenMd: number | null;
  seasonCloseMd: number | null;
  venueId: string | null;
  venueName: string | null;
  hours: CourtHours | null;
  prices: CourtPrice[];
};

export type GuideEntry = {
  courtId: string;
  /** The venue's name when the row has one, so a Parks site and its bubble read as one place. */
  name: string;
  /** "6 hard courts, indoor". */
  facts: string;
  /** "Open today, season ends Apr 30", "Open now, until 11:00 pm". */
  open: string;
  /** "From $36 an hour", or null when no price is published. */
  price: string | null;
  surface: CourtSurface | null;
  /** Where the row came from, for the credit line (OSM rows carry their ODbL credit). */
  credit: string;
};

export type GuideSection = {
  title: string | null;
  entries: GuideEntry[];
  /** Said when the section has no entries. */
  empty?: string | null;
};

export type Guide = {
  id: GuideId;
  title: string;
  /** One line for the list of guides on Home and the map list. */
  blurb: string;
  intro: string;
  sections: GuideSection[];
  /** A line under the lists, such as where the prices came from. */
  note: string | null;
  /** Source credits of the rows shown, OpenStreetMap's included (ODbL). */
  credits: string[];
  /** How many venues the guide lists. */
  count: number;
};

// Seasons and the clock ------------------------------------------------------------------

/** Client mirror of court_in_season on a New York month-day (407 is April 7). */
export function inSeasonOn(c: Pick<GuideCourt, 'seasonOpenMd' | 'seasonCloseMd'>, md: number): boolean {
  const { seasonOpenMd: open, seasonCloseMd: close } = c;
  if (open == null || close == null) return true;
  return open <= close ? md >= open && md <= close : md >= open || md <= close;
}

/** Days from month-day `from` to month-day `to`, going forward, in a 365-day year. */
export function daysUntil(from: number, to: number): number {
  const ord = (md: number) => {
    const m = Math.floor(md / 100);
    const d = md % 100;
    const before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][m - 1] ?? 0;
    return before + d;
  };
  return (ord(to) - ord(from) + 365) % 365;
}

const WEEK_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** New York weekday (0 is Sunday) and minutes after midnight, whatever the phone's zone. */
export function newYorkClock(now: Date): { dow: number; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(now);
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dow = names.indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    const m = Number(parts.find((p) => p.type === 'minute')?.value);
    if (dow >= 0 && Number.isFinite(h) && Number.isFinite(m)) return { dow, minutes: (h % 24) * 60 + m };
  } catch {
    // Fall through to the phone's own clock.
  }
  return { dow: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
}

const hhmm = (s: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Whether listed hours have the court open at `now`, and until when. Null when the hours
 * are not known. An interval that ends after midnight ("22:00" to "02:00") runs into the
 * next day, like court_open_at on the server.
 */
export function openNow(hours: CourtHours | null, now: Date): { open: boolean; until: number | null } | null {
  if (!hours) return null;
  const { dow, minutes } = newYorkClock(now);
  const today = hours[WEEK_KEYS[dow]] ?? [];
  const yesterday = hours[WEEK_KEYS[(dow + 6) % 7]] ?? [];
  for (const [o, c] of today) {
    const open = hhmm(o);
    const close = hhmm(c);
    if (open == null || close == null) continue;
    const end = close <= open ? close + 24 * 60 : close;
    if (minutes >= open && minutes < end) return { open: true, until: end };
  }
  for (const [o, c] of yesterday) {
    const open = hhmm(o);
    const close = hhmm(c);
    if (open == null || close == null || close > open) continue;
    if (minutes < close) return { open: true, until: close };
  }
  return { open: false, until: null };
}

// Shared row helpers ---------------------------------------------------------------------

type RowState = GuideCourt & { inSeason: boolean };

function withSeason(c: GuideCourt, md: number): RowState {
  return { ...c, inSeason: inSeasonOn(c, md) };
}

/** A seasonal indoor row is a bubble (same rule as courtKind and the server's court_kind). */
export function isBubble(c: Pick<GuideCourt, 'indoor' | 'seasonOpenMd'>): boolean {
  return c.indoor === true && c.seasonOpenMd != null;
}

function surfaceOf(c: Pick<GuideCourt, 'surfaces'>): CourtSurface | null {
  return c.surfaces.find((s) => s !== 'unknown' && s !== 'other') ?? null;
}

function entryFor(c: RowState, open: string, price?: string | null): GuideEntry {
  return {
    courtId: c.id,
    name: c.venueName ?? c.name,
    facts: courtFactsLine(c),
    open,
    price: price === undefined ? cheapestPriceLine(c, c.prices) : price,
    surface: surfaceOf(c),
    credit: sourceCredit(c),
  };
}

/** One row per venue: the first row `better` prefers. Rows without a venue stand alone. */
function onePerVenue(rows: readonly RowState[], better: (a: RowState, b: RowState) => number): RowState[] {
  const best = new Map<string, RowState>();
  for (const r of rows) {
    const key = r.venueId ?? `court:${r.id}`;
    const cur = best.get(key);
    if (!cur || better(r, cur) < 0) best.set(key, r);
  }
  return [...best.values()];
}

const byName = (a: RowState, b: RowState) =>
  (a.venueName ?? a.name).localeCompare(b.venueName ?? b.name) || a.id.localeCompare(b.id);

const openRank = (c: RowState) => ({ open: 0, unconfirmed: 1, closed: 2 })[openness(c)];

function credits(entries: readonly GuideEntry[]): string[] {
  return [...new Set(entries.map((e) => e.credit))];
}

function visible(courts: readonly GuideCourt[], md: number): RowState[] {
  return courts.filter(isVisibleCourt).map((c) => withSeason(c, md));
}

// Boroughs -------------------------------------------------------------------------------

const BOROUGHS = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'] as const;
const BOROUGH_LABELS: Record<string, string> = { Bronx: 'The Bronx' };
const NO_BOROUGH = 'Borough not listed';

function boroughOrder(b: string): number {
  const i = (BOROUGHS as readonly string[]).indexOf(b);
  return i < 0 ? (b === NO_BOROUGH ? BOROUGHS.length + 1 : BOROUGHS.length) : i;
}

// Bubbles open this winter ---------------------------------------------------------------

/** Bubbles opening within this many days are listed too, with the day they open. */
export const OPENS_SOON_DAYS = 45;

/**
 * Bubbles (seasonal indoor rows) that are in season today or open within OPENS_SOON_DAYS,
 * not marked closed, one per venue, grouped by borough in a fixed order.
 */
export function bubblesThisWinter(courts: readonly GuideCourt[], now: Date): GuideSection[] {
  const md = newYorkMonthDay(now);
  const rows = visible(courts, md).filter(
    (c) =>
      isBubble(c) &&
      c.status !== 'closed' &&
      (c.inSeason || (c.seasonOpenMd != null && daysUntil(md, c.seasonOpenMd) <= OPENS_SOON_DAYS)),
  );
  const picked = onePerVenue(rows, (a, b) => Number(!a.inSeason) - Number(!b.inSeason) || openRank(a) - openRank(b) || byName(a, b));
  const groups = new Map<string, RowState[]>();
  for (const r of picked) {
    const b = r.borough && r.borough.trim() ? r.borough.trim() : NO_BOROUGH;
    groups.set(b, [...(groups.get(b) ?? []), r]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => boroughOrder(a) - boroughOrder(b) || a.localeCompare(b))
    .map(([borough, list]) => ({
      title: BOROUGH_LABELS[borough] ?? borough,
      entries: list
        .sort((a, b) => Number(!a.inSeason) - Number(!b.inSeason) || byName(a, b))
        .map((r) =>
          entryFor(
            r,
            r.inSeason ? courtListOpenLine(r) : `Opens for the winter ${monthDayLabel(r.seasonOpenMd!)}`,
          ),
        ),
    }));
}

// The cheapest indoor hour ---------------------------------------------------------------

/** How many venues "The cheapest indoor hour" lists. */
export const CHEAPEST_LIMIT = 10;

/** The lowest hourly court-time price open to anyone, or null. Members, senior and junior rates never count. */
export function cheapestHour(prices: readonly CourtPrice[]): CourtPrice | null {
  return (
    prices
      .filter((p) => !isRestrictedPrice(p) && p.unit === 'hour' && (p.kind === 'court_time' || p.kind === 'permit'))
      .sort((a, b) => a.amountCents - b.amountCents || (a.maxCents ?? a.amountCents) - (b.maxCents ?? b.amountCents))[0] ??
    null
  );
}

/** "$36 an hour, non-members", or "Free, weekday mornings" for a free hour. */
export function hourPriceLine(p: CourtPrice): string {
  const amount = p.amountCents === 0 ? 'Free' : formatPrice(p);
  return `${amount}, ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}`;
}

export type CheapestIndoor = { entries: GuideEntry[]; prices: CourtPrice[] };

/**
 * Indoor rows (bubbles included) that are not closed and in season today, with a published
 * hourly price open to anyone, cheapest first, one per venue (its cheapest row).
 */
export function cheapestIndoorHour(courts: readonly GuideCourt[], now: Date, limit = CHEAPEST_LIMIT): CheapestIndoor {
  const md = newYorkMonthDay(now);
  const rows = visible(courts, md)
    .filter((c) => c.indoor === true && openness(c) !== 'closed')
    .map((c) => ({ row: c, hour: cheapestHour(c.prices) }))
    .filter((x): x is { row: RowState; hour: CourtPrice } => x.hour !== null);
  const hourOf = new Map(rows.map((x) => [x.row.id, x.hour]));
  const cents = (r: RowState) => hourOf.get(r.id)!.amountCents;
  const picked = onePerVenue(
    rows.map((x) => x.row),
    (a, b) => cents(a) - cents(b) || byName(a, b),
  )
    .sort((a, b) => cents(a) - cents(b) || byName(a, b))
    .slice(0, limit);
  return {
    entries: picked.map((r) => entryFor(r, courtListOpenLine(r), hourPriceLine(hourOf.get(r.id)!))),
    prices: picked.map((r) => hourOf.get(r.id)!),
  };
}

// Courts with lights ---------------------------------------------------------------------

export type LitCourts = {
  outdoor: GuideEntry[];
  indoor: GuideEntry[];
  /** Outdoor courts with lights closed for the season, and the earliest day one reopens. */
  outdoorClosed: { count: number; reopens: number | null };
};

/**
 * Courts you can play after dark that are open now: outdoor rows with lights, and indoor
 * rows (every indoor court is lit), open and in season today. When a row lists its hours,
 * it must be open at this minute ("Open now, until 11:00 pm"); without hours the catalog's
 * open line is shown.
 */
export function courtsWithLights(courts: readonly GuideCourt[], now: Date): LitCourts {
  const md = newYorkMonthDay(now);
  const rows = visible(courts, md).filter((c) => c.indoor === true || (c.indoor === false && c.lit === true));
  const openRows: { row: RowState; line: string }[] = [];
  for (const r of rows) {
    if (openness(r) !== 'open') continue;
    const at = openNow(r.hours, now);
    if (at && !at.open) continue;
    openRows.push({ row: r, line: at?.until != null ? `Open now, until ${minutesLabel(at.until % (24 * 60))}` : courtListOpenLine(r) });
  }
  const lineOf = new Map(openRows.map((x) => [x.row.id, x.line]));
  const pick = (list: RowState[]) =>
    onePerVenue(list, byName)
      .sort(byName)
      .map((r) => entryFor(r, lineOf.get(r.id)!));
  const outdoorClosed = rows.filter((r) => r.indoor === false && (!r.inSeason || r.status === 'closed'));
  const reopen = outdoorClosed
    .map((r) => r.seasonOpenMd ?? (r.sourceName === 'nyc_parks' ? NYC_PARKS_SEASON.open : null))
    .filter((x): x is number => x != null)
    .sort((a, b) => daysUntil(md, a) - daysUntil(md, b))[0];
  return {
    outdoor: pick(openRows.filter((x) => x.row.indoor === false).map((x) => x.row)),
    indoor: pick(openRows.filter((x) => x.row.indoor === true).map((x) => x.row)),
    outdoorClosed: {
      count: onePerVenue(outdoorClosed, byName).length,
      reopens: reopen ?? null,
    },
  };
}

/** "No outdoor court with lights is open now. 42 with lights reopen for the season from Apr 7." */
export function outdoorLightsEmptyLine(closed: LitCourts['outdoorClosed']): string {
  if (!closed.count) return 'No outdoor court with lights is open now.';
  const n = closed.count === 1 ? '1 outdoor place with lights is' : `${closed.count} outdoor places with lights are`;
  const when = closed.reopens != null ? `, the first reopening ${monthDayLabel(closed.reopens)}` : '';
  return `No outdoor court with lights is open now. ${n} closed for the season${when}.`;
}

// Clay in New York -----------------------------------------------------------------------

const CLAY = new Set<CourtSurface>(['clay', 'green_clay']);

export type ClayCourts = { open: GuideEntry[]; closed: GuideEntry[] };

/** Every public clay court (red or green), one per venue: open ones first, then those closed for the season. */
export function clayInNewYork(courts: readonly GuideCourt[], now: Date): ClayCourts {
  const md = newYorkMonthDay(now);
  const rows = visible(courts, md).filter((c) => c.surfaces.some((s) => CLAY.has(s)));
  const picked = onePerVenue(rows, (a, b) => openRank(a) - openRank(b) || byName(a, b));
  const open = picked.filter((r) => openness(r) !== 'closed').sort((a, b) => openRank(a) - openRank(b) || byName(a, b));
  const closed = picked.filter((r) => openness(r) === 'closed').sort(byName);
  return { open: open.map((r) => entryFor(r, courtListOpenLine(r))), closed: closed.map((r) => entryFor(r, courtListOpenLine(r))) };
}

// The guides -----------------------------------------------------------------------------

const TITLES: Record<GuideId, string> = {
  bubbles: 'Bubbles open this winter, by borough',
  'cheapest-indoor': 'The cheapest indoor hour',
  lights: 'Courts with lights',
  clay: 'Clay in New York',
};

export function guideTitle(id: GuideId): string {
  return TITLES[id];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function pricesNote(prices: readonly CourtPrice[]): string | null {
  if (!prices.length) return null;
  const latest = prices.map((p) => p.checkedOn).sort().at(-1)!;
  const d = new Date(`${latest}T12:00:00Z`);
  const label = Number.isNaN(d.getTime())
    ? latest
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `Prices are each venue's published rates, last checked ${label}. Confirm with the venue before you book.`;
}

/** Builds one guide from catalog rows. The intro is the house voice: plain, no hype. */
export function buildGuide(id: GuideId, courts: readonly GuideCourt[], now: Date): Guide {
  if (id === 'bubbles') {
    const sections = bubblesThisWinter(courts, now);
    const entries = sections.flatMap((s) => s.entries);
    return {
      id,
      title: TITLES[id],
      blurb: entries.length ? `${plural(entries.length, 'bubble', 'bubbles')} open or opening soon` : 'No bubble listed as open yet',
      intro:
        'From fall to spring, inflatable domes go up over some outdoor courts so play can carry on through the cold. ' +
        'These are the bubbles open now or opening soon, by borough. Most take bookings by the hour on their own sites.',
      sections: sections.length ? sections : [{ title: null, entries: [], empty: 'No bubble in the catalog is open or opening soon.' }],
      note: null,
      credits: credits(entries),
      count: entries.length,
    };
  }
  if (id === 'cheapest-indoor') {
    const { entries, prices } = cheapestIndoorHour(courts, now);
    return {
      id,
      title: TITLES[id],
      blurb: entries.length
        ? `From ${formatDollars(prices[0].amountCents)} an hour, lowest first`
        : 'No indoor hourly prices published yet',
      intro:
        'What an hour of indoor court time costs anyone who walks up, lowest first. Member, senior and junior rates are left out. ' +
        'Evenings and weekends often cost more, so open a court to see every price it publishes.',
      sections: [{ title: null, entries, empty: 'No indoor venue open today publishes an hourly price yet.' }],
      note: pricesNote(prices),
      credits: credits(entries),
      count: entries.length,
    };
  }
  if (id === 'lights') {
    const lit = courtsWithLights(courts, now);
    const entries = [...lit.outdoor, ...lit.indoor];
    return {
      id,
      title: TITLES[id],
      blurb: entries.length ? `${plural(entries.length, 'place', 'places')} to play after dark, open now` : 'Nothing with lights open right now',
      intro:
        'Places to play after dark that are open now. Every indoor court has lights, so they are all here. ' +
        'Outdoor courts with lights are listed when they are open; a court that lists its hours shows when it closes.',
      sections: [
        { title: 'Outdoors', entries: lit.outdoor, empty: outdoorLightsEmptyLine(lit.outdoorClosed) },
        { title: 'Indoors', entries: lit.indoor, empty: 'No indoor court is listed as open right now.' },
      ],
      note: null,
      credits: credits(entries),
      count: entries.length,
    };
  }
  const clay = clayInNewYork(courts, now);
  const entries = [...clay.open, ...clay.closed];
  return {
    id,
    title: TITLES[id],
    blurb: clay.open.length
      ? `${plural(clay.open.length, 'place', 'places')} open now, ${clay.closed.length} closed for the season`
      : `${plural(clay.closed.length, 'place', 'places')}, closed until the season opens`,
    intro:
      'Red and green clay is softer underfoot and slows the ball down. Here is every clay court in the catalog: ' +
      'the ones open now first, then the ones closed for the season, with the day each reopens.',
    sections: [
      { title: 'Open now', entries: clay.open, empty: 'No clay court is open right now.' },
      { title: 'Closed for the season', entries: clay.closed, empty: null },
    ].filter((s) => s.entries.length || s.empty),
    note: null,
    credits: credits(entries),
    count: entries.length,
  };
}

export function buildGuides(courts: readonly GuideCourt[], now: Date): Guide[] {
  return GUIDE_IDS.map((id) => buildGuide(id, courts, now));
}
