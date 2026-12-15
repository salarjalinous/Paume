import { assertEquals } from '@std/assert';

import {
  type CourtForGoogle,
  DAILY_DETAILS,
  DAILY_PHOTOS,
  type GoogleDeps,
  handleCourtGoogle,
  MAX_PHOTOS,
} from './handler.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const PLACE = 'ChIJabcdefghij123';
const court = (over: Partial<CourtForGoogle> = {}): CourtForGoogle => ({
  id: ID,
  name: 'McCarren Park Tennis Courts',
  latitude: 40.72,
  longitude: -73.95,
  access: 'public',
  googlePlaceId: null,
  ...over,
});

type Call = { url: string; init?: RequestInit };

function google(
  opts: { match?: string | null; details?: unknown; detailsStatus?: number; searchStatus?: number } = {},
) {
  const calls: Call[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('places:searchText')) {
      if (opts.searchStatus) return Promise.resolve(new Response('{}', { status: opts.searchStatus }));
      const body = JSON.parse(String(init?.body));
      const match = opts.match === undefined ? PLACE : opts.match;
      const places = match && body.includedType === 'tennis_court' ? [{ id: match }] : [];
      return Promise.resolve(Response.json({ places }));
    }
    if (url.includes('/media?')) {
      const n = url.match(/photos\/(p\d)/)?.[1];
      return Promise.resolve(Response.json({ photoUri: `https://lh3.googleusercontent.com/${n}` }));
    }
    if (url.includes('/places/')) {
      if (opts.detailsStatus) return Promise.resolve(new Response('{}', { status: opts.detailsStatus }));
      return Promise.resolve(
        Response.json(
          opts.details ?? {
            displayName: { text: 'McCarren Park Tennis Courts' },
            rating: 4.3,
            userRatingCount: 212,
            googleMapsUri: 'https://maps.google.com/?cid=1',
            photos: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].map((p) => ({
              name: `places/${PLACE}/photos/${p}`,
              widthPx: 1200,
              heightPx: 800,
              authorAttributions: [{ displayName: `Author ${p}`, uri: 'https://maps.google.com/contrib/1' }],
              googleMapsUri: 'https://maps.google.com/photo',
            })),
          },
        ),
      );
    }
    return Promise.resolve(new Response(null, { status: 500 }));
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

function deps(over: Partial<GoogleDeps> = {}, c: CourtForGoogle | null = court()) {
  const saved: [string, string][] = [];
  const g = google();
  const d: GoogleDeps = {
    apiKey: 'key',
    fetch: g.fetch,
    court: () => Promise.resolve(c),
    savePlaceId: (id, p) => {
      saved.push([id, p]);
      return Promise.resolve();
    },
    take: (n) => Promise.resolve(n),
    ...over,
  };
  return { d, saved, calls: g.calls };
}

const post = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) });

Deno.test('matches the court, keeps only the place ID, and returns rating and up to six photos', async () => {
  const { d, saved, calls } = deps();
  const res = await handleCourtGoogle(post({ court_id: ID }), d);
  assertEquals(res.headers.get('cache-control'), 'private, no-store');
  const { place } = await res.json();
  assertEquals(saved, [[ID, PLACE]]);
  assertEquals(place.rating, 4.3);
  assertEquals(place.ratingCount, 212);
  assertEquals(place.mapsUri, 'https://maps.google.com/?cid=1');
  assertEquals(place.photos.length, MAX_PHOTOS);
  assertEquals(place.photos[0].uri, 'https://lh3.googleusercontent.com/p1');
  assertEquals(place.photos[0].authors, [{ name: 'Author p1', uri: 'https://maps.google.com/contrib/1' }]);
  // Text Search asks for IDs only (the free tier), a tennis court, in a small box.
  const search = calls.find((c) => c.url.endsWith('places:searchText'))!;
  assertEquals((search.init?.headers as Record<string, string>)['x-goog-fieldmask'], 'places.id');
  const body = JSON.parse(String(search.init?.body));
  assertEquals(body.includedType, 'tennis_court');
  assertEquals(body.strictTypeFiltering, true);
  assertEquals(body.locationRestriction.rectangle.low.latitude < 40.72, true);
  assertEquals(body.locationRestriction.rectangle.high.latitude - 40.72 < 0.003, true);
  // The key never appears in a URL the app sees.
  assertEquals(JSON.stringify(place).includes('key'), false);
});

Deno.test('a known place ID skips the search', async () => {
  const { d, saved, calls } = deps({}, court({ googlePlaceId: PLACE }));
  const { place } = await (await handleCourtGoogle(post({ court_id: ID }), d)).json();
  assertEquals(place.ratingCount, 212);
  assertEquals(saved, []);
  assertEquals(calls.some((c) => c.url.endsWith('places:searchText')), false);
});

Deno.test('no tennis court on Google nearby: no place, nothing saved, no details call', async () => {
  const g = google({ match: null });
  const { d, saved } = deps({ fetch: g.fetch });
  const { place } = await (await handleCourtGoogle(post({ court_id: ID }), d)).json();
  assertEquals(place, null);
  assertEquals(saved, []);
  assertEquals(g.calls.some((c) => c.url.includes('/places/')), false);
});

Deno.test('clubs also try sports_club', async () => {
  const g = google({ match: null });
  const { d } = deps({ fetch: g.fetch }, court({ access: 'members' }));
  await handleCourtGoogle(post({ court_id: ID }), d);
  const types = g.calls
    .filter((c) => c.url.endsWith('places:searchText'))
    .map((c) => JSON.parse(String(c.init?.body)).includedType);
  assertEquals(types, ['tennis_court', 'sports_club']);
});

Deno.test('no rating without reviews; non-https links are dropped', async () => {
  const g = google({
    details: { rating: 5, userRatingCount: 0, googleMapsUri: 'javascript:alert(1)', photos: [] },
  });
  const { d } = deps({ fetch: g.fetch }, court({ googlePlaceId: PLACE }));
  const { place } = await (await handleCourtGoogle(post({ court_id: ID }), d)).json();
  assertEquals(place.rating, null);
  assertEquals(place.mapsUri, null);
});

Deno.test('without an API key the feature is off and Google is never called', async () => {
  const { d, calls } = deps({ apiKey: undefined });
  assertEquals(await (await handleCourtGoogle(post({ court_id: ID }), d)).json(), { place: null, disabled: true });
  assertEquals(calls.length, 0);
});

Deno.test('quota exhausted (the cost cap) or Google errors: a quiet empty answer', async () => {
  const g = google({ detailsStatus: 429 });
  const { d } = deps({ fetch: g.fetch }, court({ googlePlaceId: PLACE }));
  const res = await handleCourtGoogle(post({ court_id: ID }), d);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { place: null, unavailable: 'quota' });
  const g2 = google({ searchStatus: 500 });
  const res2 = await handleCourtGoogle(post({ court_id: ID }), deps({ fetch: g2.fetch }).d);
  assertEquals(await res2.json(), { place: null, unavailable: 'error' });
});

Deno.test('private or unknown courts, bad ids and GET are refused', async () => {
  const { d } = deps({}, null);
  assertEquals((await handleCourtGoogle(post({ court_id: ID }), d)).status, 404);
  assertEquals((await handleCourtGoogle(post({ court_id: 'nope' }), d)).status, 400);
  assertEquals((await handleCourtGoogle(new Request('http://x', { method: 'POST', body: '{' }), d)).status, 400);
  assertEquals((await handleCourtGoogle(new Request('http://x'), d)).status, 405);
});

Deno.test('the daily cap: no budget means no Details call; a short budget trims photos', async () => {
  const g = google();
  const { d } = deps({ fetch: g.fetch, take: () => Promise.resolve(-1) }, court({ googlePlaceId: PLACE }));
  assertEquals(await (await handleCourtGoogle(post({ court_id: ID }), d)).json(), {
    place: null,
    unavailable: 'quota',
  });
  assertEquals(g.calls.length, 0);

  const g2 = google();
  const { d: d2 } = deps({ fetch: g2.fetch, take: () => Promise.resolve(1) }, court({ googlePlaceId: PLACE }));
  const { place } = await (await handleCourtGoogle(post({ court_id: ID }), d2)).json();
  assertEquals(place.photos.length, 1);
  assertEquals(g2.calls.filter((c) => c.url.includes('/media?')).length, 1);
});

Deno.test('no match spends no budget', async () => {
  let taken = 0;
  const g = google({ match: null });
  const { d } = deps({
    fetch: g.fetch,
    take: (n) => {
      taken++;
      return Promise.resolve(n);
    },
  });
  await handleCourtGoogle(post({ court_id: ID }), d);
  assertEquals(taken, 0);
});

Deno.test('six photos a page, and the default daily budget stays under $50 in a 31-day month', () => {
  assertEquals(MAX_PHOTOS, 6);
  assertEquals(DAILY_PHOTOS, DAILY_DETAILS * MAX_PHOTOS);
  const month = (n: number, free: number, perK: number) => (Math.max(0, n * 31 - free) * perK) / 1000;
  const worst = month(DAILY_DETAILS, 1000, 20) + month(DAILY_PHOTOS, 1000, 7);
  assertEquals(worst < 50, true, `worst month $${worst.toFixed(2)}`);
});
