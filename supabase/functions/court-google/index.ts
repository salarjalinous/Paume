// Live Google Maps rating and photos for a court page (docs/specs/google-places.md).
import { createClient } from '@supabase/supabase-js';

import { DAILY_DETAILS, DAILY_PHOTOS, handleCourtGoogle } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

/** A daily limit from the environment, or the default (the $50 a month cap). */
function limit(name: string, fallback: number): number {
  const n = Number(Deno.env.get(name));
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

Deno.serve((req) =>
  handleCourtGoogle(req, {
    apiKey: Deno.env.get('GOOGLE_PLACES_API_KEY') || undefined,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8_000) }),
    async court(id) {
      // courts_by_id applies the public-court filter (Rule 1, Rule 4) and gives lat/lng.
      const { data, error } = await admin.rpc('courts_by_id', { p_ids: [id] });
      if (error) throw new Error(`courts_by_id: ${error.message}`);
      const row = (data ?? [])[0];
      if (!row) return null;
      const { data: extra, error: e2 } = await admin.from('courts').select('google_place_id').eq('id', id).single();
      if (e2) throw new Error(`courts: ${e2.message}`);
      return {
        id: row.id,
        name: row.name,
        latitude: row.latitude,
        longitude: row.longitude,
        access: row.access,
        googlePlaceId: extra?.google_place_id ?? null,
      };
    },
    async take(photos) {
      const { data, error } = await admin.rpc('google_places_take', {
        p_photos: photos,
        p_max_details: limit('GOOGLE_DAILY_DETAILS', DAILY_DETAILS),
        p_max_photos: limit('GOOGLE_DAILY_PHOTOS', DAILY_PHOTOS),
      });
      if (error) throw new Error(`google_places_take: ${error.message}`);
      return Number(data);
    },
    async savePlaceId(courtId, placeId) {
      const { error } = await admin.from('courts').update({ google_place_id: placeId }).eq('id', courtId).is(
        'google_place_id',
        null,
      );
      if (error) console.error(`save place id: ${error.message}`);
    },
  })
);
