import type { CourtHours } from './hours.ts';

// Mirrors the enums in supabase/migrations/*_courts_catalog.sql.
export type CourtSurface =
  | 'hard' | 'clay' | 'green_clay' | 'grass' | 'artificial_grass' | 'carpet' | 'other' | 'unknown';
export type CourtAccess = 'public' | 'permit' | 'pay_and_play' | 'members' | 'school' | 'private' | 'unknown';
export type CourtStatus = 'open' | 'closed' | 'removed' | 'unknown';
export type ReviewStatus = 'needs_review' | 'approved' | 'rejected';
// Mirror the enums in supabase/migrations/*_court_access.sql.
export type PriceKind = 'permit' | 'court_time' | 'contract' | 'membership' | 'initiation' | 'guest_fee' | 'other';
export type PriceUnit = 'hour' | 'visit' | 'month' | 'season' | 'year' | 'one_time';

/** One published price, read from `source_url` on `checked_on` (docs/specs/court-access.md). */
export type SeedPrice = {
  kind: PriceKind;
  /** Who and when, short: "Non-members, prime time". */
  label: string;
  /** Lowest price in cents; the only price when max_cents is null. */
  amount_cents: number;
  /** Highest price in cents when the venue gives a range. */
  max_cents: number | null;
  unit: PriceUnit;
  note: string | null;
  /** Where to buy or book this, when the venue has a page for it. */
  url?: string | null;
  source_url: string;
  /** ISO date the price was read on source_url. */
  checked_on: string;
};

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
  /** The venue's own homepage. */
  websiteUrl?: string | null;
  /** One or two sentences for players on who can play and how to book. */
  accessNote?: string | null;
  /** ISO date the access note, website and booking link were checked. */
  accessCheckedOn?: string | null;
  /**
   * Published prices. Undefined leaves a court's stored prices alone (OSM rows); an array,
   * even an empty one, replaces them on load.
   */
  prices?: SeedPrice[];
  /**
   * Weekly opening hours, New York time (src/hours.ts). Null or undefined is unknown. On a
   * re-seed a value refreshes the stored hours; null clears them only on curated rows,
   * whose committed file is the reviewed record.
   */
  hours?: CourtHours | null;
  sourceRecord: unknown;
};
