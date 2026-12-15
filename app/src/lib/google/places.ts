import type { Court } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/** Mirrors `supabase/functions/court-google/handler.ts`. Nothing here is stored. */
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

/**
 * Google content shows until Paume's own players have this many ratings or rankings for
 * the court; after that the court page leads with players only and keeps a plain link.
 */
export const GOOGLE_UNTIL_PAUME_RATINGS = 10;

export function wantsGoogle(summary: { ratings: number; scorePlayers: number }): boolean {
  return summary.ratings < GOOGLE_UNTIL_PAUME_RATINGS && summary.scorePlayers < GOOGLE_UNTIL_PAUME_RATINGS;
}

const https = (u: unknown): string | null => (typeof u === 'string' && u.startsWith('https://') ? u : null);

/** Keeps only well-formed fields with https links; anything else is dropped. */
export function parsePlace(raw: unknown): GooglePlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const photos = Array.isArray(p.photos) ? p.photos : [];
  return {
    name: typeof p.name === 'string' ? p.name : null,
    rating: typeof p.rating === 'number' ? p.rating : null,
    ratingCount: typeof p.ratingCount === 'number' ? p.ratingCount : 0,
    mapsUri: https(p.mapsUri),
    photos: photos
      .map((ph: Record<string, unknown>) => ({
        uri: https(ph?.uri) ?? '',
        width: typeof ph?.width === 'number' ? ph.width : 0,
        height: typeof ph?.height === 'number' ? ph.height : 0,
        authors: (Array.isArray(ph?.authors) ? ph.authors : [])
          .filter((a: Record<string, unknown>) => typeof a?.name === 'string')
          .map((a: Record<string, unknown>) => ({ name: a.name as string, uri: https(a.uri) })),
        mapsUri: https(ph?.mapsUri),
      }))
      .filter((ph) => ph.uri),
  };
}

/**
 * The court's Google rating and photos, live through the `court-google` Edge Function
 * (the API key stays on the server). Null when there is no match, no backend, the
 * feature is off, or Google is unavailable; the page then shows a plain link.
 */
export async function loadGooglePlace(courtId: string): Promise<GooglePlace | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.functions.invoke('court-google', {
    method: 'POST',
    body: { court_id: courtId },
  });
  if (error) return null;
  return parsePlace((data as { place?: unknown } | null)?.place);
}

/** A Google Maps search for the court, for the plain link. Free, needs no API key. */
export function googleMapsSearchUrl(court: Pick<Court, 'name' | 'borough' | 'location'>): string {
  const q = [court.name, court.borough].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
