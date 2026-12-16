import type { NearbyCourt } from '@/lib/courts/nearby';
import { surfaceFamily, type CourtSurface } from '@/lib/courts/types';
import { collapseByVenue, EMPTY_VENUES, venueOf, type VenueIndex } from '@/lib/venues/venues';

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
    properties: { id: string; surface: CourtSurface; count: number; scores: boolean; venue: string | null };
  }[];
};

/**
 * The courts the map draws a pin for: one per venue (a Parks site and the bubble over it
 * are one place), the row open today standing for it, so the pin looks like what a player
 * can play now and opens that row's page, which shows the whole venue. Courts without a
 * venue keep their own pin.
 */
export function mapPins<T extends NearbyCourt>(courts: readonly T[], venues: VenueIndex = EMPTY_VENUES): T[] {
  return collapseByVenue(courts, venues);
}

/**
 * The pin that stands for a court: the court's own, or the pin of its venue when another
 * row of the venue stands for it. Null when nothing shown matches.
 */
export function pinIdFor(
  courtId: string | null | undefined,
  pins: readonly Pick<NearbyCourt, 'id'>[],
  venues: VenueIndex = EMPTY_VENUES,
): string | null {
  if (!courtId) return null;
  if (pins.some((p) => p.id === courtId)) return courtId;
  const v = venueOf(venues, courtId);
  return (v && pins.find((p) => venueOf(venues, p.id)?.id === v.id)?.id) || null;
}

/**
 * Courts as map features, one per venue. Carries no user data, only catalog fields. A
 * venue's pin counts the courts of every loaded row of the venue.
 */
export function courtsToGeoJSON(
  courts: readonly NearbyCourt[],
  venues: VenueIndex = EMPTY_VENUES,
): CourtFeatureCollection {
  const counts = new Map<string, number>();
  for (const c of courts) {
    const v = venueOf(venues, c.id);
    if (v) counts.set(v.id, (counts.get(v.id) ?? 0) + (c.courtCount ?? 1));
  }
  return {
    type: 'FeatureCollection',
    features: mapPins(courts, venues).map((c) => {
      const venue = venueOf(venues, c.id)?.id ?? null;
      return {
        type: 'Feature',
        id: c.id,
        geometry: { type: 'Point', coordinates: [c.location.longitude, c.location.latitude] },
        properties: {
          id: c.id,
          surface: markerSurface(c.surfaces),
          count: venue ? (counts.get(venue) ?? 1) : (c.courtCount ?? 1),
          scores: c.status === 'open' && c.inSeason,
          venue,
        },
      };
    }),
  };
}
