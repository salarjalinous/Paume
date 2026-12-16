import data from '../../../assets/data/parks-entrances.json';
import type { Court } from '@/lib/courts/types';

/**
 * The entrance nearest the tennis courts at NYC's big multi-entrance parks
 * (app/assets/data/parks-entrances.json). Park addresses in the catalog are the park's
 * bounds ("5 Av To Central Park W, 59 St To 110 St"), and a pin in the middle of a park
 * routes to whichever road is nearest; these entries say where to walk in.
 */
export type ParkEntrance = {
  id: string;
  park: string;
  /** Where the courts are, in the source's words. */
  courtsAt: string;
  /** How to walk in. */
  enter: string;
  /** A street corner or address for Apple Maps, or null to route to the court's own pin. */
  directionsTo: string | null;
  sourceUrl: string;
  checkedOn: string;
};

type Entry = {
  id: string;
  park: string;
  name: string;
  latitude: [number, number] | null;
  courts_at: string;
  enter: string;
  directions_to: string | null;
  source_url: string;
  checked_on: string;
};

const ENTRIES = (data.entrances as Entry[]).map((e) => ({ ...e, pattern: new RegExp(e.name, 'i') }));

/** The entrance for this court, or null when it is not at one of the big parks. */
export function entranceFor(court: Pick<Court, 'name' | 'location'>): ParkEntrance | null {
  const lat = court.location.latitude;
  const e = ENTRIES.find(
    (x) => x.pattern.test(court.name) && (!x.latitude || (lat >= x.latitude[0] && lat < x.latitude[1])),
  );
  if (!e) return null;
  return {
    id: e.id,
    park: e.park,
    courtsAt: e.courts_at,
    enter: e.enter,
    directionsTo: e.directions_to,
    sourceUrl: e.source_url,
    checkedOn: e.checked_on,
  };
}

/** Apple Maps directions: to the entrance when there is one, else to the court's pin. */
export function directionsUrl(court: Pick<Court, 'location'>, entrance: ParkEntrance | null): string {
  if (entrance?.directionsTo) return `https://maps.apple.com/?daddr=${encodeURIComponent(entrance.directionsTo)}`;
  return `https://maps.apple.com/?daddr=${court.location.latitude},${court.location.longitude}`;
}
