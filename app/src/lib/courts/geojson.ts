import type { NearbyCourt } from '@/lib/courts/nearby';
import { surfaceFamily, type CourtSurface } from '@/lib/courts/types';

/** The surface a map marker is colored by: the first known surface, or unknown. */
export function markerSurface(surfaces: readonly CourtSurface[]): CourtSurface {
  return surfaces.find((s) => surfaceFamily(s) !== null) ?? surfaces.find((s) => s !== 'unknown') ?? 'unknown';
}

export type CourtFeatureCollection = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    id: string;
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: { id: string; surface: CourtSurface; count: number; scores: boolean };
  }[];
};

/** Courts as map features. Carries no user data, only catalog fields. */
export function courtsToGeoJSON(courts: readonly NearbyCourt[]): CourtFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: courts.map((c) => ({
      type: 'Feature',
      id: c.id,
      geometry: { type: 'Point', coordinates: [c.location.longitude, c.location.latitude] },
      properties: {
        id: c.id,
        surface: markerSurface(c.surfaces),
        count: c.courtCount ?? 1,
        scores: c.status === 'open' && c.inSeason,
      },
    })),
  };
}
