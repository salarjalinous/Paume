// Mirrors the enums in supabase/migrations/*_courts_catalog.sql.
export type CourtSurface =
  | 'hard' | 'clay' | 'green_clay' | 'grass' | 'artificial_grass' | 'carpet' | 'other' | 'unknown';
export type CourtAccess = 'public' | 'permit' | 'pay_and_play' | 'members' | 'school' | 'private' | 'unknown';
export type CourtStatus = 'open' | 'closed' | 'removed' | 'unknown';
export type ReviewStatus = 'needs_review' | 'approved' | 'rejected';

export type SeedCourt = {
  sourceName: string;
  sourceId: string;
  sourceUrl: string | null;
  /** License of the source record, e.g. 'ODbL-1.0'. Required by the database. */
  sourceLicense: string;
  name: string;
  latitude: number;
  longitude: number;
  courtCount: number | null;
  surfaces: CourtSurface[];
  indoor: boolean | null;
  lit: boolean | null;
  access: CourtAccess;
  status: CourtStatus;
  reviewStatus: ReviewStatus;
  /** Why the record needs a person to look at it, for the review list. */
  reviewReason: string | null;
  /** Outdoor season as month * 100 + day, both or neither. */
  seasonOpenMd: number | null;
  seasonCloseMd: number | null;
  borough: string | null;
  address: string | null;
  /** The venue's own booking page (curated rows). */
  bookingUrl?: string | null;
  operator?: string | null;
  sourceRecord: unknown;
};
