import type { CourtAccess, SurfaceFamily } from '@/lib/courts/types';
import type { CourtFilter } from '@/lib/courts/filters';
import type { GuideId } from '@/lib/guides/guides';
import type { EditorialGuideId } from '@/lib/guides/permits';
import type { PhotoKind, PhotoNote, PhotoSource } from '@/lib/photos/types';
import type { Verdict } from '@/lib/ranking/insertion';
import type { CourtKind } from '@/lib/ratings/meters';
import type { SavedKind } from '@/lib/saved/saved';

/** What kind of court was opened: never which one. */
export type CourtType = { surface: SurfaceFamily | 'unknown'; access: CourtAccess; indoor: boolean | null };

/**
 * The only events the app sends (docs/analytics.md, PRD section 7). No coordinates ever,
 * and no court, venue, check-in, hit or invite ids or codes: where someone plays is
 * location, so it stays out of analytics. Where a question needs to know what kind of
 * court, an event carries the court type or the venue kind (outdoor, indoor, bubble),
 * never which court. Search events never carry the words typed (a park or neighborhood
 * name is a place). Every event and property here is documented in docs/analytics.md and
 * docs/privacy/data-map.md; add it there in the same change.
 */
export type AnalyticsEvents = {
  /** A new player saved their username: the last step before the app is theirs. */
  onboarding_completed: Record<string, never>;
  /**
   * The answer to the system location prompt, and which in-app primer asked (`nearby`: the map
   * or Home; `checkin`: the check-in screen). `precise` is iOS full accuracy or Android fine
   * location, null when not granted. Never a position.
   */
  permission_location_result: {
    status: 'granted' | 'denied' | 'undetermined';
    purpose: 'nearby' | 'checkin';
    precise: boolean | null;
  };
  court_opened: CourtType;
  /** The player tapped I played here and the phone had a fresh fix. Never the fix or the court. */
  checkin_started: Record<string, never>;
  checkin_result: { status: string; reason: string | null; points: number; new_court: boolean };
  /** A verified check-in was the first of its week: `weeks` is the streak length now. */
  streak_extended: { weeks: number };
  /** The server deleted the account. Sent before sign-out, from the same anonymous install id. */
  account_deleted: Record<string, never>;
  /** Plan a hit: how many players and how long, never the court, time or link (docs/specs/hits.md). */
  hit_planned: { spots: number; duration_min: number };
  /** `answer: 'in'` is a join. */
  hit_answered: { answer: 'in' | 'out' };
  /** The share sheet for a hit link opened. `completed` is iOS's "shared" answer; Android always says true. */
  hit_shared: { from: 'planner' | 'hit_page'; completed: boolean };
  /** Your friend invite went out: through the share sheet (`link`) or shown as a QR code (`qr`, completed null). */
  invite_shared: { method: 'link' | 'qr'; completed: boolean | null };
  /** Someone opened an invite link in the app. Never the code or whose link it is. */
  invite_opened: { signed_in: boolean };
  /** The person who opened the link tapped Add and the request went through. */
  invite_redeemed: Record<string, never>;
  /** A court went onto (`saved: true`) or off a private list. Never the court. */
  save_toggled: { list: SavedKind; saved: boolean };
  /** A court the player played without checking in was added to their record. Whether a month was given; never the court or the month. */
  session_logged: { dated: boolean };
  /** The stamp share sheet opened and closed without an error (the OS does not say whether it was sent). */
  stamp_shared: Record<string, never>;
  /** The server found no court for a search. Only how many characters were typed, never the words. */
  search_no_results: { query_length: number };
  /** A filter on the map or list was turned on or off; `active` is how many are on after the tap. */
  filter_used: { filter: CourtFilter; on: boolean; active: number };
  /** A rating was saved. The venue kind (which questions were asked) and how many were answered. */
  rating_submitted: { kind: CourtKind; answered: number };
  /** One pairwise answer while ranking. `asked` is how many questions this ranking has asked so far. */
  rank_compared: { verdict: Verdict; asked: number };
  /** A winter guide was opened. The guide, never a court in it. */
  guide_opened: { guide: GuideId | EditorialGuideId };
  /** A tip, a nets or clay report, or a price went through (docs/specs/court-reports.md). The kind only, never the court, words or price. */
  court_report_sent: { kind: 'tip' | 'nets' | 'clay' | 'price' };
  /** A photo went through (docs/specs/photos.md). What it is of, where it came from and what screening said; never the court, check-in or photo. */
  photo_added: { kind: PhotoKind; source: PhotoSource; result: PhotoNote };
};

export type AnalyticsEventName = keyof AnalyticsEvents;
