/**
 * The ODbL share-alike export (docs/decisions.md, ODbL export): every court row whose data
 * came from OpenStreetMap (source_license 'ODbL-1.0'), as Paume shows it today, with
 * Paume's corrections (name, access, status, season, surfaces, hours and the rest a person
 * reviewed) and the venue it is linked to, as one GeoJSON FeatureCollection under the ODbL.
 *
 * Only rows players can see: never private, opted out, removed or rejected rows (the same
 * filter as the RLS read policy), so the file publishes nothing the app does not. No player
 * data of any kind: no check-ins, ratings, scores or counts.
 */

export const ODBL = 'ODbL-1.0';
export const ODBL_ATTRIBUTION = '© OpenStreetMap contributors, https://www.openstreetmap.org/copyright';
export const ODBL_LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';

/** A court row as the export reads it from the database (service role). */
export type OdblCourtRow = {
  id: string;
  name: string;
  source_name: string;
  source_id: string;
  source_url: string | null;
  source_license: string;
  access: string;
  status: string;
  review_status: string;
  opted_out: boolean;
  surfaces: string[] | null;
  court_count: number | null;
  indoor: boolean | null;
  lit: boolean | null;
  borough: string | null;
  address: string | null;
  season_open_md: number | null;
  season_close_md: number | null;
  hours: unknown;
  venue_id: string | null;
};

export type Pin = { latitude: number; longitude: number };
export type Venue = { id: string; name: string };

/** The same rows clients may read (RLS): not private, opted out, removed or rejected. */
export function exportable(c: Pick<OdblCourtRow, 'source_license' | 'access' | 'status' | 'review_status' | 'opted_out'>): boolean {
  return c.source_license === ODBL && !c.opted_out && c.access !== 'private' && c.status !== 'removed' && c.review_status !== 'rejected';
}

/** The FeatureCollection, sorted by id so two runs on the same data give the same file. */
export function odblGeoJson(
  rows: readonly OdblCourtRow[],
  pins: ReadonlyMap<string, Pin>,
  venues: ReadonlyMap<string, Venue>,
  generatedOn: string,
) {
  const features = rows
    .filter(exportable)
    .filter((c) => pins.has(c.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => {
      const pin = pins.get(c.id)!;
      const venue = c.venue_id ? venues.get(c.venue_id) ?? null : null;
      return {
        type: 'Feature' as const,
        id: c.id,
        geometry: { type: 'Point' as const, coordinates: [round6(pin.longitude), round6(pin.latitude)] },
        properties: {
          paume_id: c.id,
          name: c.name,
          source: c.source_name,
          source_id: c.source_id,
          source_url: c.source_url,
          license: ODBL,
          access: c.access,
          status: c.status,
          surfaces: c.surfaces ?? [],
          court_count: c.court_count,
          indoor: c.indoor,
          lit: c.lit,
          borough: c.borough,
          address: c.address,
          season_open_md: c.season_open_md,
          season_close_md: c.season_close_md,
          hours: c.hours ?? null,
          venue_id: venue?.id ?? null,
          venue_name: venue?.name ?? null,
          paume_url: `https://playpaume.com/c/${c.id}`,
        },
      };
    });
  return {
    type: 'FeatureCollection' as const,
    name: 'Paume court corrections to OpenStreetMap data',
    license: ODBL,
    license_url: ODBL_LICENSE_URL,
    attribution: ODBL_ATTRIBUTION,
    generated_on: generatedOn,
    features,
  };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
