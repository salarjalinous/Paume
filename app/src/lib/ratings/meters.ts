/**
 * Rating meters as data (docs/specs/ratings.md section 2). Every meter is optional.
 * Which meters a player is asked depends on the court and the session: lighting
 * only after dark at lit courts, wind and shade only outdoors, booking only where
 * there is something to book, value only where play costs money.
 */
import type { Court } from "@/lib/courts/types";

export type MeterId =
  | "wait"
  | "surface"
  | "cleanliness"
  | "lighting"
  | "nets_lines"
  | "wind"
  | "shade"
  | "amenities"
  | "booking"
  | "value";

export type Amenity = "water" | "restrooms" | "benches" | "parking";
export const AMENITIES: readonly Amenity[] = [
  "water",
  "restrooms",
  "benches",
  "parking",
];
export const AMENITY_LABELS: Record<Amenity, string> = {
  water: "Water",
  restrooms: "Restrooms",
  benches: "Benches",
  parking: "Parking",
};

export const WAIT_CHOICES = [
  "walked_on",
  "under_15",
  "15_to_45",
  "over_45",
] as const;
export type WaitChoice = (typeof WAIT_CHOICES)[number];
export const WAIT_LABELS: Record<WaitChoice, string> = {
  walked_on: "Walked on",
  under_15: "Under 15 min",
  "15_to_45": "15 to 45 min",
  over_45: "Over 45 min",
};

export type ScaleMeter = {
  id: Exclude<MeterId, "wait" | "amenities">;
  label: string;
  low: string;
  high: string;
};

/** Five-step meters, in the order the rating sheet shows them. */
export const SCALE_METERS: readonly ScaleMeter[] = [
  { id: "surface", label: "Surface", low: "Rough", high: "Pristine" },
  { id: "nets_lines", label: "Nets and lines", low: "Worn", high: "Crisp" },
  { id: "cleanliness", label: "Cleanliness", low: "Messy", high: "Spotless" },
  { id: "lighting", label: "Lighting", low: "Dim", high: "Bright, even" },
  { id: "wind", label: "Wind", low: "Very windy", high: "Calm" },
  { id: "shade", label: "Shade", low: "None", high: "Plenty" },
  { id: "booking", label: "Booking ease", low: "Hard", high: "Easy" },
  { id: "value", label: "Value", low: "Poor", high: "Great" },
];

export type RatingContext = {
  court: Pick<Court, "indoor" | "lit" | "access">;
  /** The check-in happened after local sunset. */
  night: boolean;
};

const BOOKABLE = new Set(["permit", "pay_and_play", "members"]);
/** NYC Parks permits are paid, so permit courts are asked about value too. */
const PAID = new Set(["permit", "pay_and_play", "members"]);

export function meterApplies(id: MeterId, ctx: RatingContext): boolean {
  switch (id) {
    case "lighting":
      return ctx.night && ctx.court.lit === true;
    case "wind":
    case "shade":
      return ctx.court.indoor !== true;
    case "booking":
      return BOOKABLE.has(ctx.court.access);
    case "value":
      return PAID.has(ctx.court.access);
    default:
      return true;
  }
}

export function scaleMetersFor(ctx: RatingContext): ScaleMeter[] {
  return SCALE_METERS.filter((m) => meterApplies(m.id, ctx));
}

export type RatingDraft = {
  wait?: WaitChoice;
  scales?: Partial<Record<ScaleMeter["id"], number>>;
  amenities?: Partial<Record<Amenity, boolean>>;
};

/**
 * The payload for rate_court: only answered meters that apply, scales as whole
 * numbers 1 to 5. Returns null when nothing was answered (nothing to send).
 */
export function toMetersPayload(
  draft: RatingDraft,
  ctx: RatingContext,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (draft.wait && WAIT_CHOICES.includes(draft.wait)) out.wait = draft.wait;
  for (const m of SCALE_METERS) {
    const v = draft.scales?.[m.id];
    if (v === undefined || !meterApplies(m.id, ctx)) continue;
    if (!Number.isInteger(v) || v < 1 || v > 5) continue;
    out[m.id] = v;
  }
  const amen: Partial<Record<Amenity, boolean>> = {};
  for (const a of AMENITIES) {
    const v = draft.amenities?.[a];
    if (typeof v === "boolean") amen[a] = v;
  }
  if (Object.keys(amen).length > 0) out.amenities = amen;
  return Object.keys(out).length > 0 ? out : null;
}
