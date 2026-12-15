import { SURFACE_LABELS, type Court, type CourtSurface } from '@/lib/courts/types';

/**
 * The facts players look at first, broken out so screens can set them large: how many
 * courts, the surface, indoor or out, lights. `courtSummary` keeps the one-line version.
 */
export type CourtFacts = {
  /** Number of courts, or null when not confirmed. */
  count: number | null;
  /** "court" or "courts". */
  countWord: string;
  /** The first known surface, for its color. Null when no surface is known. */
  surface: CourtSurface | null;
  /** "Green clay". */
  surfaceLabel: string | null;
  /** "and hard", for a site with more than one surface. */
  moreSurfaces: string | null;
  /** "Indoor" or "Outdoor"; null when not known. */
  setting: string | null;
  /** "Lights", "No lights", or null when not known. */
  lights: string | null;
};

export function courtFacts(c: Pick<Court, 'surfaces' | 'courtCount' | 'lit' | 'indoor'>): CourtFacts {
  const known = c.surfaces.filter((s) => s !== 'unknown');
  const rest = known.slice(1).map((s) => SURFACE_LABELS[s].toLowerCase());
  return {
    count: c.courtCount && c.courtCount > 0 ? c.courtCount : null,
    countWord: c.courtCount === 1 ? 'court' : 'courts',
    surface: known[0] ?? null,
    surfaceLabel: known[0] ? SURFACE_LABELS[known[0]] : null,
    moreSurfaces: rest.length ? `and ${rest.join(' and ')}` : null,
    setting: c.indoor === true ? 'Indoor' : c.indoor === false ? 'Outdoor' : null,
    lights: c.lit === true ? 'Lights' : c.lit === false ? 'No lights' : null,
  };
}

/** "26 courts" or null. */
export function countText(f: Pick<CourtFacts, 'count' | 'countWord'>): string | null {
  return f.count ? `${f.count} ${f.countWord}` : null;
}

/** "Green clay and hard" or null. */
export function surfaceText(f: Pick<CourtFacts, 'surfaceLabel' | 'moreSurfaces'>): string | null {
  return f.surfaceLabel ? [f.surfaceLabel, f.moreSurfaces].filter(Boolean).join(' ') : null;
}

/** Spoken summary for the facts row: "26 courts, green clay and hard, outdoor, lights". */
export function factsLabel(f: CourtFacts): string {
  return [
    countText(f) ?? 'Court count not confirmed',
    surfaceText(f)?.toLowerCase() ?? 'surface not confirmed',
    f.setting?.toLowerCase(),
    f.lights?.toLowerCase(),
  ]
    .filter(Boolean)
    .join(', ');
}

/** The quiet line under the big facts on the map card: "indoor, lights, 0.4 mi". */
export function factsDetailLine(f: CourtFacts, distance: string | null): string {
  const parts = [f.setting === 'Indoor' ? 'Indoor' : null, f.lights === 'Lights' ? 'lights' : null, distance].filter(Boolean) as string[];
  const line = parts.join(', ');
  return line ? line[0].toUpperCase() + line.slice(1) : '';
}
