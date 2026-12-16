/**
 * Public court catalog types shared by the map, the repository, and tests.
 *
 * Rule 1: private courts (residential) never reach the client. The database hides them
 * (RLS); `isVisibleCourt` filters again before anything renders.
 */

import type { CourtHours } from '@/lib/courts/hours';

export type LatLng = { latitude: number; longitude: number };

export type CourtSurface =
  | 'hard'
  | 'clay'
  | 'green_clay'
  | 'grass'
  | 'artificial_grass'
  | 'carpet'
  | 'other'
  | 'unknown';

export type CourtAccess = 'public' | 'permit' | 'pay_and_play' | 'members' | 'school' | 'private' | 'unknown';
export type CourtStatus = 'open' | 'closed' | 'removed' | 'unknown';
export type ReviewStatus = 'needs_review' | 'approved' | 'rejected';

export type Court = {
  id: string;
  name: string;
  location: LatLng;
  courtCount: number | null;
  surfaces: CourtSurface[];
  indoor: boolean | null;
  lit: boolean | null;
  access: CourtAccess;
  status: CourtStatus;
  reviewStatus: ReviewStatus;
  /** In its outdoor season today (always true for year-round courts). */
  inSeason: boolean;
  /**
   * Season as month * 100 + day (407 is April 7), null for year round. Only the queries
   * that return it (find_courts, search_courts) fill it; absent means not loaded.
   */
  seasonOpenMd?: number | null;
  seasonCloseMd?: number | null;
  /**
   * Weekly opening hours, New York time (`courts.hours`), null when unknown. Added by
   * `withHours` (lib/courts/hours-api.ts) after a load; absent means not read.
   */
  hours?: CourtHours | null;
  borough: string | null;
  bookingUrl: string | null;
  sourceName: string;
  sourceUrl: string | null;
  sourceLicense: string;
};

export function isVisibleCourt(c: Pick<Court, 'access' | 'status' | 'reviewStatus'>): boolean {
  return c.access !== 'private' && c.status !== 'removed' && c.reviewStatus !== 'rejected';
}

/**
 * Client-side mirror of court_scores_points (Rule 4), for copy only. The server decides
 * points; this only lets the app say "no points here today" before a check-in.
 */
export function scoresPointsToday(c: Pick<Court, 'access' | 'status' | 'reviewStatus' | 'inSeason'>): boolean {
  return (
    isVisibleCourt(c) &&
    c.reviewStatus === 'approved' &&
    c.status === 'open' &&
    c.inSeason &&
    ['public', 'permit', 'pay_and_play', 'members'].includes(c.access)
  );
}

export const SURFACE_LABELS: Record<CourtSurface, string> = {
  hard: 'Hard',
  clay: 'Red clay',
  green_clay: 'Green clay',
  grass: 'Grass',
  artificial_grass: 'Artificial grass',
  carpet: 'Carpet',
  other: 'Other surface',
  unknown: 'Surface unknown',
};

/** Stadium groups surfaces the way players talk about them. */
export type SurfaceFamily = 'hard' | 'clay' | 'grass' | 'carpet';

export function surfaceFamily(s: CourtSurface): SurfaceFamily | null {
  if (s === 'hard') return 'hard';
  if (s === 'clay' || s === 'green_clay') return 'clay';
  if (s === 'grass' || s === 'artificial_grass') return 'grass';
  if (s === 'carpet') return 'carpet';
  return null;
}

export const ACCESS_LABELS: Record<CourtAccess, string> = {
  public: 'Free and open',
  permit: 'Permit needed',
  pay_and_play: 'Pay to play',
  members: 'Members and guests',
  school: 'School courts, hours vary',
  private: 'Private',
  unknown: 'Access not confirmed',
};

/** One line under a court name: surfaces, count, lights. */
export function courtSummary(c: Pick<Court, 'surfaces' | 'courtCount' | 'lit' | 'indoor'>): string {
  // Reads as one phrase: "Green clay and hard, 26 courts, lights".
  const surfaces = c.surfaces
    .filter((s) => s !== 'unknown')
    .map((s, i) => (i === 0 ? SURFACE_LABELS[s] : SURFACE_LABELS[s].toLowerCase()));
  return [
    surfaces.length ? surfaces.join(' and ') : null,
    c.courtCount ? `${c.courtCount} ${c.courtCount === 1 ? 'court' : 'courts'}` : null,
    c.indoor ? 'indoor' : null,
    c.lit ? 'lights' : null,
  ]
    .filter(Boolean)
    .join(', ');
}
