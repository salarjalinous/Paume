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

## Batch 1: projects and public keys

1. **Expo.** In `app/`, run `npx eas-cli@latest init` and pick `salars-team`. It adds `extra.eas.projectId` to `app.json`. Then `npx eas-cli@latest update:configure` adds the updates URL.
2. **Supabase.** New project `paume`, region East US. Note the project ref.
3. **Mapbox.** New public token scoped to Paume (URL restrictions optional for mobile).
4. **PostHog.** New project `Paume`, US cloud, session replay off, "discard client IP" on.
5. **Public keys** into EAS environment variables (development, preview, production): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (publishable key), `EXPO_PUBLIC_MAPBOX_TOKEN`, `EXPO_PUBLIC_POSTHOG_KEY`. Command: `npx eas-cli@latest env:create`. For local runs, `npx eas-cli@latest env:pull --environment development`.

## Batch 2: database and seed (GitHub secrets)

Add repository secrets at github.com/salarjalinous/Paume/settings/secrets/actions:

| Secret | Where to find it |
| --- | --- |
| `SUPABASE_DB_URL` | Supabase > Connect > Session pooler connection string, with the database password filled in |
| `SUPABASE_URL` | Supabase > Project Settings > API |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Project Settings > API Keys > Secret key. Server only |
| `SUPABASE_ACCESS_TOKEN` | supabase.com/dashboard/account/tokens |
| `SUPABASE_PROJECT_REF` | The id in your project URL |

Then from the Actions tab:

1. **Deploy database** with "Apply" checked. Applies `supabase/migrations`.
2. **Seed courts** without "load". Download the `courts-seed` artifact: `courts-review.csv` is the list to check, and `raw/nycparks.json` lets us confirm the NYC Parks schema (the mapper was written defensively because the sandbox could not reach it).
3. **Seed courts** again with "load" checked once the review looks right.
4. Add indoor and year-round courts by hand (see `docs/specs/courts-catalog.md`): in January the Parks outdoor courts are closed.

## Batch 3: first build on your iPhone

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
3. **App Attest:** add Edge Function secret `APPLE_TEAM_ID` (developer.apple.com > Membership). Without it every check-in stays pending. If the build complains about provisioning, turn on App Attest and Declared Age Range for `app.paume.mobile` in the Apple identifiers list.
4. **Field testers** on simulators or Android: add their auth user ids to the function secret `TRUSTED_TESTER_IDS` (comma-separated).
5. **Redirect URL:** add `paume://auth/callback` in Supabase > Authentication > URL Configuration.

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
