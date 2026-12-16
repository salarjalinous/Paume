import { SURFACE_LABELS, surfaceFamily, type CourtSurface, type SurfaceFamily } from '@/lib/courts/types';

import { formatStampDate } from './stamp';
import { checkinSurfaces } from './surface';
import type { MyCheckin, Stadium } from './mine';

export const FAMILY_LABELS: Record<SurfaceFamily, string> = {
  hard: 'Hard',
  clay: 'Clay',
  grass: 'Grass',
  carpet: 'Carpet',
};

/** "Hard, Clay. Grass and carpet still to play." */
export function surfacesLine(played: readonly SurfaceFamily[]): string {
  const all: SurfaceFamily[] = ['hard', 'clay', 'grass', 'carpet'];
  const missing = all.filter((f) => !played.includes(f)).map((f) => FAMILY_LABELS[f].toLowerCase());
  const done = played.map((f) => FAMILY_LABELS[f]).join(', ');
  if (!played.length) return 'No surfaces yet. Hard, clay, grass, and carpet to play.';
  if (!missing.length) return `${done}. Every surface played.`;
  const rest =
    missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
  return `${done}. ${rest[0].toUpperCase()}${rest.slice(1)} still to play.`;
}

export function stadiumLine(s: Stadium): string {
  const courts = `${s.courts} ${s.courts === 1 ? 'court' : 'courts'}`;
  if (!s.boroughs.length) return courts;
  return `${courts} in ${s.boroughs.length === 1 ? s.boroughs[0] : `${s.boroughs.length} boroughs`}`;
}

/** Row subtitle in the check-in list: date, the surface played when known, and a pending note. */
export function checkinSubtitle(c: MyCheckin): string {
  const surface = checkinSurfaces(c).find((s) => s !== 'unknown');
  return [
    formatStampDate(c.playedOn),
    surface ? SURFACE_LABELS[surface] : null,
    c.status === 'pending' ? 'Waiting to confirm' : null,
    c.hidden ? 'Hidden from friends' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Courts played per surface family, for the Stadium tiles. A court with two surfaces counts for both. */
export function surfaceCourtCounts(
  favorites: readonly { surfaces: readonly CourtSurface[] }[],
): Record<SurfaceFamily, number> {
  const counts: Record<SurfaceFamily, number> = { hard: 0, clay: 0, grass: 0, carpet: 0 };
  for (const f of favorites) {
    const fams = new Set(f.surfaces.map(surfaceFamily).filter((x): x is SurfaceFamily => x !== null));
    for (const fam of fams) counts[fam]++;
  }
  return counts;
}
