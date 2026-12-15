// Google Maps rating and photos for a court page (docs/specs/google-places.md).
//
// Live only: nothing Google returns is stored or cached, except the place ID, which
// Google's terms allow keeping. The API key never leaves this function. Google's
// photo URLs go to the app, which shows them with Google's attribution. Costs are capped
// by a daily budget in the database (google_places_take, GOOGLE_DAILY_DETAILS and
// GOOGLE_DAILY_PHOTOS, default 38 and 228); without GOOGLE_PLACES_API_KEY the
// function answers `{ place: null, disabled: true }` and the app shows a plain link.

export type CourtForGoogle = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  access: string;
  googlePlaceId: string | null;
};

export interface GoogleDeps {
  /** A public court (RLS rules: never private, removed, rejected or opted out), or null. */
  court(id: string): Promise<CourtForGoogle | null>;
  /** Remembers the matched place ID on the court (the only Google data Paume keeps). */
  savePlaceId(courtId: string, placeId: string): Promise<void>;
  /**
   * Reserves today's budget for one Details call and up to `photos` photo calls
   * (`google_places_take`). Returns how many photos may be fetched, or -1 when the daily
   * cap is reached.
   */
  take(photos: number): Promise<number>;
  apiKey: string | undefined;
  fetch: typeof fetch;
}

export type GooglePhoto = {
  uri: string;
  width: number;
  height: number;
  authors: { name: string; uri: string | null }[];
  mapsUri: string | null;
};

export type GooglePlace = {
  name: string | null;
  rating: number | null;
  ratingCount: number;
  mapsUri: string | null;
  photos: GooglePhoto[];
};

/** Photos per court page (founder, 2026-12-15: up to 6, fewer pages a day to stay under $50). */
export const MAX_PHOTOS = 6;
export const PHOTO_MAX_WIDTH_PX = 900;
/**
 * Default daily budget: 38 court pages with up to 6 photos each. A 31-day month at the
 * cap is 1,178 Details ($3.56 after 1,000 free at $20/1,000) plus 7,068 Photos ($42.48
 * after 1,000 free at $7/1,000), about $46, under the founder's $50 a month.
 */
export const DAILY_DETAILS = 38;
export const DAILY_PHOTOS = DAILY_DETAILS * MAX_PHOTOS;
/** Half the side of the box a match must fall in, in degrees of latitude (about 280 m). */
export const MATCH_BOX_DEG = 0.0025;

const API = 'https://places.googleapis.com/v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const HEADERS = { 'cache-control': 'private, no-store' };

/** Courts listed by clubs and pay-to-play venues are often typed as clubs on Google. */
const CLUB_ACCESS = new Set(['members', 'pay_and_play']);

/**
 * Finds the court's Google place with Text Search (IDs Only, the free tier): a tennis
 * court (or, for clubs, a sports club) inside a small box around the court. Never a
 * park or anything else nearby, so a park's rating is never shown as the court's.
 */
export async function matchPlace(court: CourtForGoogle, deps: GoogleDeps): Promise<string | null> {
  const dLat = MATCH_BOX_DEG;
  const dLng = MATCH_BOX_DEG / Math.max(Math.cos((court.latitude * Math.PI) / 180), 0.1);
  const types = CLUB_ACCESS.has(court.access) ? ['tennis_court', 'sports_club'] : ['tennis_court'];
  for (const includedType of types) {
    const res = await deps.fetch(`${API}/places:searchText`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': deps.apiKey!,
        'x-goog-fieldmask': 'places.id',
      },
      body: JSON.stringify({
        textQuery: `${court.name} tennis`,
        includedType,
        strictTypeFiltering: true,
        pageSize: 1,
        locationRestriction: {
          rectangle: {
            low: { latitude: court.latitude - dLat, longitude: court.longitude - dLng },
            high: { latitude: court.latitude + dLat, longitude: court.longitude + dLng },
          },
        },
      }),
    });
    if (!res.ok) throw new Error(`searchText ${res.status}`);
    const id = ((await res.json()) as { places?: { id?: string }[] }).places?.[0]?.id;
    if (id && PLACE_ID.test(id)) return id;
  }
  return null;
}

type DetailsPhoto = {
  name?: string;
  widthPx?: number;
  heightPx?: number;
  authorAttributions?: { displayName?: string; uri?: string }[];
  googleMapsUri?: string;
};

async function photoUri(name: string, deps: GoogleDeps): Promise<string | null> {
  const res = await deps.fetch(
    `${API}/${name}/media?maxWidthPx=${PHOTO_MAX_WIDTH_PX}&skipHttpRedirect=true`,
    { headers: { 'x-goog-api-key': deps.apiKey! } },
  );
  if (!res.ok) return null;
  const uri = ((await res.json()) as { photoUri?: string }).photoUri;
  return uri && uri.startsWith('https://') ? uri : null;
}

/** Place Details for the rating, count, Maps link and photos, then up to `maxPhotos` photo URLs. */
export async function loadPlace(
  placeId: string,
  deps: GoogleDeps,
  maxPhotos = MAX_PHOTOS,
): Promise<GooglePlace | null> {
  const res = await deps.fetch(`${API}/places/${placeId}`, {
    headers: {
      'x-goog-api-key': deps.apiKey!,
      'x-goog-fieldmask': 'displayName,rating,userRatingCount,googleMapsUri,photos',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`details ${res.status}`);
  const d = (await res.json()) as {
    displayName?: { text?: string };
    rating?: number;
    userRatingCount?: number;
    googleMapsUri?: string;
    photos?: DetailsPhoto[];
  };
  const picked = (d.photos ?? []).filter((p) => typeof p.name === 'string').slice(
    0,
    Math.max(0, Math.min(maxPhotos, MAX_PHOTOS)),
  );
  const uris = await Promise.all(picked.map((p) => photoUri(p.name!, deps).catch(() => null)));
  const photos: GooglePhoto[] = [];
  picked.forEach((p, i) => {
    const uri = uris[i];
    if (!uri) return;
    photos.push({
      uri,
      width: p.widthPx ?? 0,
      height: p.heightPx ?? 0,
      authors: (p.authorAttributions ?? [])
        .filter((a) => a.displayName)
        .map((a) => ({ name: a.displayName!, uri: a.uri?.startsWith('https://') ? a.uri : null })),
      mapsUri: p.googleMapsUri?.startsWith('https://') ? p.googleMapsUri : null,
    });
  });
  const count = typeof d.userRatingCount === 'number' ? d.userRatingCount : 0;
  return {
    name: d.displayName?.text ?? null,
    rating: typeof d.rating === 'number' && count > 0 ? d.rating : null,
    ratingCount: count,
    mapsUri: d.googleMapsUri?.startsWith('https://') ? d.googleMapsUri : null,
    photos,
  };
}

export async function handleCourtGoogle(req: Request, deps: GoogleDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  let courtId: unknown;
  try {
    courtId = ((await req.json()) as { court_id?: unknown }).court_id;
  } catch {
    return Response.json({ error: 'bad_request' }, { status: 400, headers: HEADERS });
  }
  if (typeof courtId !== 'string' || !UUID.test(courtId)) {
    return Response.json({ error: 'bad_request' }, { status: 400, headers: HEADERS });
  }
  if (!deps.apiKey) return Response.json({ place: null, disabled: true }, { headers: HEADERS });

  const court = await deps.court(courtId);
  if (!court) return Response.json({ error: 'not_found' }, { status: 404, headers: HEADERS });

  try {
    let placeId = court.googlePlaceId && PLACE_ID.test(court.googlePlaceId) ? court.googlePlaceId : null;
    if (!placeId) {
      placeId = await matchPlace(court, deps);
      if (placeId) await deps.savePlaceId(court.id, placeId);
    }
    if (!placeId) return Response.json({ place: null }, { headers: HEADERS });
    // The daily cap (founder's $50 a month): no budget, no Details call.
    const photos = await deps.take(MAX_PHOTOS);
    if (photos < 0) return Response.json({ place: null, unavailable: 'quota' }, { headers: HEADERS });
    const place = await loadPlace(placeId, deps, photos);
    return Response.json({ place }, { headers: HEADERS });
  } catch (e) {
    // Quota exhausted (the cost cap) or Google down: the app shows its plain link.
    const quota = e instanceof Error && / 429$/.test(e.message);
    return Response.json({ place: null, unavailable: quota ? 'quota' : 'error' }, { headers: HEADERS });
  }
}
