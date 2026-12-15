# Founder setup

Steps only the founder can do (accounts, keys, secrets), in order. Paume is a fork of Fuit: create **new** projects for everything below. Never point Paume at Fuit's Supabase project, keys, Expo project, or bundle id.

Rules: never paste a key into chat or commit it. Public keys (`EXPO_PUBLIC_*`) go in EAS environment variables. Server keys go in GitHub repository secrets or Supabase function secrets. Save every password in your password manager.

Accounts you already have from Fuit and can reuse as accounts (not projects): Apple Developer, Expo (`salars-team`), Supabase, Mapbox, PostHog, GitHub, Google Workspace, Resend.

Goal for Dec 20: the app on your iPhone showing seeded NYC courts on the map.

## Decisions to make first

| Decision | Proposed | Why it matters |
| --- | --- | --- |
| Bundle id | `app.paume.mobile` | Permanent once the app is on the store |
| Domain and support email | `paume.app`, `hello@paume.app` (availability not checked) | Used in app copy, privacy policy, Google OAuth branding, report emails |
| Expo project | `paume` under `salars-team` | `eas init` writes its id into `app/app.json` |

## Batch 1: projects (done 2026-12-14)

| Service | Project | Notes |
| --- | --- | --- |
| Supabase | `paume` in a new free org `Paume`, East US (North Virginia), ref `zlysnuawurjepyfkcpwc` | Separate org from Fuit so billing never mixes. Redirect URL `paume://auth/callback` added. The generated database password was not saved: reset it when the script asks |
| Expo | `paume` under `salars-team`, id `f58f3133-2b70-4d64-86b3-8e5fcddcac67` | Already in `app/app.json` with the updates URL |
| Mapbox | Default public token for now | Mapbox needs a card on file before it creates a new token. Add one and make a `Paume` public token before launch, then re-run the script |
| PostHog | `Paume` in a new free org `Paume`, US cloud, project id 817967 | Free plan allows 1 project per org. Discard client IP on; autocapture, heatmaps, web vitals and session replay off |

## Batch 2: keys (one script)

From the repo root on your Mac:

```sh
bash scripts/connect-services.sh
```

It opens each page, you copy the key and paste it (input hidden, nothing written to disk), and it sets the four `EXPO_PUBLIC_*` EAS variables for all three environments and these GitHub repository secrets:

| Secret | Where it comes from |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_PROJECT_REF` | Filled in by the script |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Project Settings > API Keys > Secret key. Server only |
| `SUPABASE_ACCESS_TOKEN` | supabase.com/dashboard/account/tokens |
| `SUPABASE_DB_URL` | Built by the script from the database password you reset (session pooler) |
| `EXPO_TOKEN` | expo.dev > salars-team > Settings > Access tokens |

Press Enter to skip any key and run the script again later. (All keys were set by hand on 2026-12-15.) For local runs, `npx eas-cli@latest env:pull --environment development` in `app/`.

## Batch 3: database and seed

After the script, from the GitHub Actions tab:

1. **Deploy database** with "Apply" checked. Applies `supabase/migrations`.
2. **Seed courts** without "load". Download the `courts-seed` artifact: `courts-review.csv` is the list to check, and `raw/nycparks.json` lets us confirm the NYC Parks schema (the mapper was written defensively because the sandbox could not reach it).
3. Indoor and bubble venues: the same artifact has `nyc-indoor.json` with pins geocoded from OpenStreetMap. Open each `paume_curated` row's `pin` link in `courts-review.csv`; when the pins sit on the courts, commit the file over `seed/data/nyc-indoor.json` (a pull request is fine). Until then those venues show with a note and earn no points.
4. **Seed courts** again with "load" checked once the review looks right.

## Batch 4: first build on your iPhone

```sh
git clone https://github.com/salarjalinous/Paume.git
cd Paume/app
npm ci
npx eas-cli@latest device:create
npx eas-cli@latest build --profile preview --platform ios
```

Install from the build link on the iPhone. For day-to-day work use `--profile development` once, then `npx expo start`.

## Check-in backend

1. **Deploy Edge Functions** from the Actions tab.
2. **Sign in with Apple:** Supabase > Authentication > Sign In / Providers > Apple, Client IDs `app.paume.mobile`.
3. **App Attest:** Edge Function secret `APPLE_TEAM_ID` = `ZKUZMVC2NY` (the Team ID, also in `app.json` `ios.appleTeamId` and `eas.json` submit; not secret). Without it every check-in stays pending. If the build complains about provisioning, turn on App Attest and Declared Age Range for `app.paume.mobile` in the Apple identifiers list.
4. **Field testers** on simulators or Android: add their auth user ids to the function secret `TRUSTED_TESTER_IDS` (comma-separated).
5. **Redirect URL:** `paume://auth/callback` is already added in Supabase > Authentication > URL Configuration.

## Google sign-in

One Google OAuth client of type Web application in a new Google Cloud project `Paume`. Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`. Paste the client id and secret into Supabase > Authentication > Providers > Google yourself. Publish the consent screen before launch (needs the privacy policy URL).

## Moderation

1. Resend: add the Paume domain, add its DNS records, create a sending key.
2. Supabase function secrets: `RESEND_API_KEY`, `MODERATION_EMAILS`, optionally `ALERT_FROM` (default `Paume Moderation <alerts@paume.app>`).
3. Make yourself a moderator in the SQL editor:
   `insert into public.moderators (user_id) select id from public.profiles where username = 'your_username';`

## Before TestFlight (Dec 27)

- App Store Connect record: name Paume, bundle id as decided, SKU `paume-ios`, privacy policy and support URLs.
- Billing alerts on Supabase, Mapbox, PostHog, Expo.
