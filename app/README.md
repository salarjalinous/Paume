# Paume app

Expo SDK 58, TypeScript, Expo Router (routes in `src/app/`). See the repo `README.md` and `docs/setup.md`.

```bash
npm install
npm run lint && npm run typecheck && npm test
npx expo start   # with a development build installed on your device
```

Environment (`npx eas-cli@latest env:pull --environment development`, or copy `.env.example` to `.env.local`): `EXPO_PUBLIC_MAPBOX_TOKEN`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (Supabase publishable key), `EXPO_PUBLIC_POSTHOG_KEY`. Without the map and Supabase values the app uses the sample courts in `src/lib/courts/sample-courts.ts` and a list view; without the PostHog key it sends no analytics.
