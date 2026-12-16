import type { CourtSurface } from '@/lib/courts/types';

/**
 * The surfaces one check-in counts for in Stadium, goals and the history glyph: the surface
 * played when known, nothing at a mixed venue without an answer (never both surfaces), and
 * the court's surfaces only for rows read without the field.
 */
export function checkinSurfaces(c: { surfaces: readonly CourtSurface[]; playedSurface?: CourtSurface | null }): CourtSurface[] {
  if (c.playedSurface === undefined) return [...c.surfaces];
  return c.playedSurface ? [c.playedSurface] : [];
}

