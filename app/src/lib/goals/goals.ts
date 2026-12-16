import type { MyCheckin } from '@/lib/checkin/mine';
import { checkinSurfaces } from '@/lib/checkin/surface';
import { NYC_CENTER } from '@/lib/courts/discover';
import { surfaceFamily, type SurfaceFamily } from '@/lib/courts/types';
import { isNightAt } from '@/lib/time/sunset';

/**
 * NYC goals (docs/specs/app-structure.md, Goals): things a player can work toward alone,
 * with nobody else on the app. Computed on the phone from the player's own verified
 * check-ins only, a venue counted once (a Parks site and its winter bubble are one place).
 * Private: never shown to anyone else, never in analytics, and worth no points (the
 * points rules live on the server and do not know about goals). Pure functions.
 */

export type GoalId = 'boroughs' | 'surfaces' | 'bubbles' | 'venues' | 'night' | 'permit' | 'club';

export type Goal = {
  id: GoalId;
  title: string;
  /** Progress so far and the target, shown as counts ("3 of 5"). */
  n: number;
  of: number;
  done: boolean;
  /** One quiet line: what is left, or how it was done. */
  detail: string;
};

/** Stadium's order: the city first, then the collection, then single moments. */
export const GOAL_ORDER: readonly GoalId[] = ['boroughs', 'surfaces', 'venues', 'bubbles', 'night', 'permit', 'club'];

export const GOAL_TITLES: Record<GoalId, string> = {
  boroughs: 'All five boroughs',
  surfaces: 'Every surface',
  venues: 'Ten venues',
  bubbles: 'Three bubbles in one winter',
  night: 'A night session',
  permit: 'A Parks permit court',
  club: 'A members club, as a guest',
};

/** The one line on the check-in result when a goal completes, in the stamp's voice. */
export const GOAL_CELEBRATIONS: Record<GoalId, string> = {
  boroughs: 'All five boroughs. lusi hic, everywhere.',
  surfaces: 'Every surface. lusi hic, on all of them.',
  venues: 'Ten venues. lusi hic, all over town.',
  bubbles: 'Three bubbles in one winter. lusi hic, under the dome.',
  night: 'A night session. lusi hic, under the lights.',
  permit: "A Parks permit court. lusi hic, on the city's courts.",
  club: 'A members club, as a guest. lusi hic, by invitation.',
};

export const NYC_BOROUGHS = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'] as const;
export type Borough = (typeof NYC_BOROUGHS)[number];

/** How a borough reads mid-sentence: "the Bronx". */
const BOROUGH_WORDS: Record<Borough, string> = {
  Manhattan: 'Manhattan',
  Brooklyn: 'Brooklyn',
  Queens: 'Queens',
  Bronx: 'the Bronx',
  'Staten Island': 'Staten Island',
};

/** "Bronx", "The Bronx", "bronx" are the Bronx; anything outside the five is null. */
export function normalizeBorough(b: string | null | undefined): Borough | null {
  const t = (b ?? '')
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, '');
  return NYC_BOROUGHS.find((x) => x.toLowerCase() === t) ?? null;
}

/**
 * The surface goal's four families. Carpet is rare in New York, so the fourth is met by
 * carpet or by any indoor court (the surfaces players meet indoors: carpet, cushioned hard).
 */
export type GoalSurface = 'hard' | 'clay' | 'grass' | 'indoor';
const GOAL_SURFACES: readonly GoalSurface[] = ['hard', 'clay', 'grass', 'indoor'];
const GOAL_SURFACE_WORDS: Record<GoalSurface, string> = {
  hard: 'hard',
  clay: 'clay',
  grass: 'grass',
  indoor: 'an indoor or carpet court',
};

export function goalSurfaces(c: Pick<MyCheckin, 'surfaces' | 'indoor' | 'playedSurface'>): GoalSurface[] {
  const fams = new Set<SurfaceFamily>(checkinSurfaces(c).map(surfaceFamily).filter((f): f is SurfaceFamily => f !== null));
  return GOAL_SURFACES.filter((s) => (s === 'indoor' ? fams.has('carpet') || c.indoor === true : fams.has(s)));
}

/** A venue counts once: the venue when the court is a row of one, else the court. */
export function venueKey(c: Pick<MyCheckin, 'courtId' | 'venueId'>): string | null {
  if (c.venueId) return `venue:${c.venueId}`;
  return c.courtId ? `court:${c.courtId}` : null;
}

/** A winter bubble: an indoor row with a season (the same rule as the venue rows' kind). */
export function isBubble(c: Pick<MyCheckin, 'indoor' | 'seasonOpenMd'>): boolean {
  return c.indoor === true && c.seasonOpenMd != null;
}

/**
 * The bubble winter: October 1 to April 30 in New York dates. NYC Parks bubbles go up in
 * the fall and come down before the outdoor courts reopen on April 7; the margins catch
 * venues that open early or close late. Keyed by the year it starts: "2026" is 2026 to 2027.
 */
export const WINTER_START_MD = 1001;
export const WINTER_END_MD = 430;

/** The winter a New York date ("2027-01-14") falls in, or null from May through September. */
export function winterOf(playedOn: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(playedOn);
  if (!m) return null;
  const year = Number(m[1]);
  const md = Number(m[2]) * 100 + Number(m[3]);
  if (md >= WINTER_START_MD) return year;
  if (md <= WINTER_END_MD) return year - 1;
  return null;
}

/** Today's New York date as "YYYY-MM-DD", whatever the phone's zone. */
export function newYorkDate(now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
}

/**
 * A night session: an outdoor court with lights, checked in after sunset or before
 * sunrise. Every indoor court is lit, so indoors is not news (the same reading as Home's
 * lights line). Sunset is taken in central New York, never at the player: it differs by
 * a minute or two across the five boroughs.
 */
export function isNightSession(c: Pick<MyCheckin, 'lit' | 'indoor' | 'checkedInAt'>): boolean {
  return c.lit === true && c.indoor !== true && isNightAt(c.checkedInAt, NYC_CENTER);
}

/** "Queens, Staten Island and the Bronx". */
function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function capitalize(s: string): string {
  return s ? `${s[0].toUpperCase()}${s.slice(1)}` : s;
}

/** Every goal in `GOAL_ORDER`, from the player's check-ins (pending ones never count). */
export function computeGoals(checkins: readonly MyCheckin[], now: Date): Goal[] {
  const verified = checkins.filter((c) => c.status === 'verified' && c.courtId);

  const boroughs = new Set<Borough>();
  const surfaces = new Set<GoalSurface>();
  const venues = new Set<string>();
  const bubblesByWinter = new Map<number, Set<string>>();
  let night = false;
  let permit = false;
  let club = false;

  for (const c of verified) {
    const key = venueKey(c);
    if (key) venues.add(key);
    const b = normalizeBorough(c.borough);
    if (b) boroughs.add(b);
    for (const s of goalSurfaces(c)) surfaces.add(s);
    if (key && isBubble(c)) {
      const w = winterOf(c.playedOn);
      if (w !== null) {
        const set = bubblesByWinter.get(w) ?? new Set<string>();
        set.add(key);
        bubblesByWinter.set(w, set);
      }
    }
    if (!night && isNightSession(c)) night = true;
    if (c.access === 'permit') permit = true;
    if (c.access === 'members') club = true;
  }

  const thisWinter = winterOf(newYorkDate(now));
  const doneWinter = [...bubblesByWinter.entries()]
    .filter(([, set]) => set.size >= 3)
    .map(([w]) => w)
    .sort((a, b) => a - b)[0];
  const bubblesNow = thisWinter !== null ? (bubblesByWinter.get(thisWinter)?.size ?? 0) : 0;

  const missingBoroughs = NYC_BOROUGHS.filter((b) => !boroughs.has(b)).map((b) => BOROUGH_WORDS[b]);
  const missingSurfaces = GOAL_SURFACES.filter((s) => !surfaces.has(s)).map((s) => GOAL_SURFACE_WORDS[s]);

  const goals: Record<GoalId, Goal> = {
    boroughs: {
      id: 'boroughs',
      title: GOAL_TITLES.boroughs,
      n: boroughs.size,
      of: 5,
      done: boroughs.size === 5,
      detail: missingBoroughs.length ? `${capitalize(listWords(missingBoroughs))} to go` : 'Every borough played',
    },
    surfaces: {
      id: 'surfaces',
      title: GOAL_TITLES.surfaces,
      n: surfaces.size,
      of: 4,
      done: surfaces.size === 4,
      detail: missingSurfaces.length
        ? `Still to play: ${listWords(missingSurfaces)}`
        : 'Hard, clay, grass, and carpet or indoor',
    },
    venues: {
      id: 'venues',
      title: GOAL_TITLES.venues,
      n: Math.min(venues.size, 10),
      of: 10,
      done: venues.size >= 10,
      detail: 'A park and the bubble over it count as one',
    },
    bubbles: {
      id: 'bubbles',
      title: GOAL_TITLES.bubbles,
      n: doneWinter !== undefined ? 3 : Math.min(bubblesNow, 3),
      of: 3,
      done: doneWinter !== undefined,
      detail:
        doneWinter !== undefined
          ? `Done in the winter of ${doneWinter} to ${doneWinter + 1}`
          : thisWinter !== null
            ? 'This winter, through April 30'
            : 'Bubbles go up in the fall',
    },
    night: {
      id: 'night',
      title: GOAL_TITLES.night,
      n: night ? 1 : 0,
      of: 1,
      done: night,
      detail: night ? 'Played under the lights' : 'An outdoor court with lights, after sunset',
    },
    permit: {
      id: 'permit',
      title: GOAL_TITLES.permit,
      n: permit ? 1 : 0,
      of: 1,
      done: permit,
      detail: permit ? 'Played on a city court' : 'NYC Parks courts that take a season or single play permit',
    },
    club: {
      id: 'club',
      title: GOAL_TITLES.club,
      n: club ? 1 : 0,
      of: 1,
      done: club,
      detail: club ? 'Played as a guest' : 'Go with a member. Clubs never show in friends activity',
    },
  };
  return GOAL_ORDER.map((id) => goals[id]);
}

/** Goals done in `after` that were not done in `before`, in `GOAL_ORDER`. */
export function newlyDone(before: readonly Goal[], after: readonly Goal[]): GoalId[] {
  const was = new Set(before.filter((g) => g.done).map((g) => g.id));
  return after.filter((g) => g.done && !was.has(g.id)).map((g) => g.id);
}

/** One celebratory line for the check-in result, or null when no goal completed. */
export function goalCelebration(before: readonly Goal[], after: readonly Goal[]): string | null {
  const first = newlyDone(before, after)[0];
  return first ? GOAL_CELEBRATIONS[first] : null;
}

/** "2 of 7 goals". */
export function goalsSummary(goals: readonly Goal[]): string {
  const done = goals.filter((g) => g.done).length;
  return `${done} of ${goals.length} done`;
}
