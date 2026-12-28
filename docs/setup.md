# Founder setup

Steps only the founder can do (accounts, keys, secrets), in order. Paume is a fork of Fuit: create **new** projects for everything below. Never point Paume at Fuit's Supabase project, keys, Expo project, or bundle id.

Rules: never paste a key into chat or commit it. Public keys (`EXPO_PUBLIC_*`) go in EAS environment variables. Server keys go in GitHub repository secrets or Supabase function secrets. Save every password in your password manager.

Accounts you already have from Fuit and can reuse as accounts (not projects): Apple Developer, Expo (`salars-team`), Supabase, Mapbox, PostHog, GitHub, Google Workspace, Resend.

Goal for Dec 20: the app on your iPhone showing seeded NYC courts on the map.

## Decisions to make first

| Decision | Proposed | Why it matters |
| --- | --- | --- |
| Bundle id | `app.paume.mobile` | Permanent once the app is on the store |
| Domain and support email | `playpaume.com` (bought 2026-12-15 on Porkbun), `hello@playpaume.com` | Used in app copy, privacy policy, Google OAuth branding, report emails |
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

## Batch 4: first build on your iPhone (TestFlight)

The phone gets the app through TestFlight internal testing: no device registration, no Apple review, and the same signing the App Store build uses. Do the first build once from your Mac, because Apple signing needs your Apple ID login. After that, builds run from GitHub with no login.

One time, on your Mac (about 10 minutes of your time, then the build runs on EAS servers):

1. Check Node: `node -v` in Terminal. If it is missing or below 20, install Node 22 LTS from https://nodejs.org.
2. Download the code while signed in to GitHub: https://github.com/salarjalinous/Paume/archive/refs/heads/main.zip and unzip it.
3. In Terminal:
   ```sh
   cd ~/Downloads/Paume-main/app
   npm ci
   npx eas-cli@latest login
   EAS_NO_VCS=1 npx eas-cli@latest build --platform ios --profile production --auto-submit
   ```
4. Answer the prompts: log in to your Apple account (you type the password and code), say yes to letting EAS generate the distribution certificate and provisioning profile, and yes to generating an App Store Connect API key. EAS keeps all three, so later builds need none of this.
5. When the build finishes it uploads to App Store Connect. Apple then takes 10 to 30 minutes to process it.
6. Add yourself as a tester: https://appstoreconnect.apple.com/apps > Paume: Tennis Courts > TestFlight > Internal Testing > the plus button > name the group "Team" > add yourself.
7. On the iPhone, install TestFlight from the App Store, open it with the same Apple account, and install Paume.

Every build after that: GitHub > Actions > "iOS build" > Run workflow (https://github.com/salarjalinous/Paume/actions/workflows/ios-build.yml). It uses `ascAppId` `6847395775` in `eas.json` submit (the Apple ID on App Store Connect > App Information for "Paume: Tennis Courts") so the build submits itself to TestFlight. If a build finishes but its submit fails, send it without rebuilding: Actions > "iOS submit" > Run workflow (https://github.com/salarjalinous/Paume/actions/workflows/ios-submit.yml), with the build id from the EAS build page or empty for the latest build.

Production builds use the `production` update channel. Until launch, the OTA workflow publishes every merge to both `preview` and `production`, so TestFlight builds pick up JavaScript changes on reopen. Before release, set the repository variable `OTA_AUTO_CHANNELS` to `preview` (Settings > Secrets and variables > Actions > Variables) and promote to production by hand (Actions > OTA update > Run workflow > channel `production`). A native change (app.json settings, plugins, native modules, icon or splash) still needs a new build.

## Check-in backend

1. **Deploy Edge Functions** from the Actions tab.
2. **Sign in with Apple:** Supabase > Authentication > Sign In / Providers > Apple, Client IDs `app.paume.mobile`.
3. **App Attest:** Edge Function secret `APPLE_TEAM_ID` = `ZKUZMVC2NY` (the Team ID, also in `app.json` `ios.appleTeamId` and `eas.json` submit; not secret). Without it every check-in stays pending. If the build complains about provisioning, turn on App Attest and Declared Age Range for `app.paume.mobile` in the Apple identifiers list.
4. **Field testers** on simulators or Android: add their auth user ids to the function secret `TRUSTED_TESTER_IDS` (comma-separated).
5. **Redirect URL:** `paume://auth/callback` is already added in Supabase > Authentication > URL Configuration.
6. **Sign in with Apple revocation on account deletion** (`docs/specs/auth.md`, Deletion). In Apple Developer, Certificates, Identifiers & Profiles, Keys, add a key, tick Sign in with Apple, Configure, choose the primary App ID `app.paume.mobile`, save, register, and download the .p8 (Apple lets you download it once). Then add Edge Function secrets: `APPLE_SIGNIN_KEY_ID` = the key's 10-character Key ID, `APPLE_SIGNIN_PRIVATE_KEY` = the whole .p8 file (`supabase secrets set APPLE_SIGNIN_PRIVATE_KEY="$(cat AuthKey_XXXXXXXXXX.p8)"`), `APPLE_SIGNIN_CLIENT_ID` = `app.paume.mobile`. `APPLE_TEAM_ID` is already set. Without them deletion still works and `ops_counts` counts `apple_revoke_not_configured`.

   To check the key, run this in the SQL editor. `delete-account` makes a harmless request to Apple, once with a throwaway key and once with the saved key, and touches no account:

   ```sql
   select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/delete-account',
     body := '{"check":"apple"}'::jsonb,
     headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret',
       (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')),
     timeout_milliseconds := 20000);
   ```

   A few seconds later, `select status_code, content from net._http_response order by id desc limit 1;` shows `"ok":true` when Apple accepts the key. `unreadable_key` means the saved text is not a .p8 file; `refused` with `invalid_client` means the key, its Key ID, the Team ID or the client ID is wrong; `inconclusive` means Apple did not tell the two keys apart, so only deleting a test account in the app can tell.
7. **App Review account:** before submitting, put the demo account's auth user id in the function secret `REVIEW_ACCOUNT_IDS` (comma-separated, at most 5). It can check in at any open court from anywhere, earns nothing, and stays out of everything public (`docs/specs/checkin.md` section 4.3). Never add a player.

## Playing weather (Home page)

The Home page shows the National Weather Service forecast for each borough. The server fetches it hourly for five fixed park locations, so no player location goes anywhere. NWS needs no account or key, and there is nothing to set up by hand: the migration creates the Vault secret that connects the hourly job to the function.

1. **Deploy database** with "Apply" checked (creates `area_weather`, the two Vault secrets and the hourly pg_cron job), then **Deploy Edge Functions** (deploys `area-weather` without JWT verification; it accepts only the Vault secret header).
2. Check it: in the SQL Editor run `select public.request_area_weather_refresh();` (it returns a request id), wait a few seconds, then `select area, temp_f, short_forecast, fetched_at from public.area_weather;` shows five rows. If not, `select status_code, content from net._http_response order by created desc limit 1;` shows the function's answer, and the function's logs say which borough failed.

If the weather brief never appears, `select name from vault.secrets;` should list `area_weather_cron_secret` and `project_url`; `select public.ensure_area_weather_vault();` creates any that are missing and keeps the rest. To rotate the secret, run `select vault.update_secret((select id from vault.secrets where name = 'area_weather_cron_secret'), replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));`. Nothing else changes, because the function reads the same Vault value.

## Push notifications

Spec: `docs/specs/notifications.md`. Needs the binary cut on December 20.

1. **APNs key, once, on your Mac.** In `app/`, run `npx eas-cli@latest credentials --platform ios`, pick `production`, open the Push Notifications option and answer yes to "Setup Push Notifications for your project" and "Generating a new Apple Push Notifications service key" (sign in with your Apple ID). The GitHub iOS build runs `--non-interactive` and cannot make the key. Running `npx eas-cli@latest build --platform ios --profile production` once on the Mac asks the same questions.
2. **Deploy database**, then **Deploy Edge Functions** (adds `push-send`, without JWT verification; it accepts only the `push_cron_secret` Vault secret). Check: `select name from vault.secrets;` lists `push_cron_secret`; if not, `select public.ensure_push_vault();`. `select jobname, schedule from cron.job;` lists `push-send`, `hit-reminders`, `weekly-open` and `purge-notifications`.
3. **Optional:** turn on enhanced push security in the Expo dashboard (project settings) and add the access token as the Supabase function secret `EXPO_ACCESS_TOKEN`.
4. **Debug:** `select kind, status, attempts, error, send_after from public.notification_outbox order by id desc limit 20;` shows what was queued and what happened; `select status_code, content from net._http_response order by created desc limit 1;` shows the last answer from `push-send`.

## Photo cleanup

**Deploy database**, then **Deploy Edge Functions** (adds `photo-sweeper`, without JWT verification; it accepts only the `push_cron_secret` Vault secret). Check: `select jobname, schedule, active from cron.job where jobname = 'photo-sweeper';` lists the job, and after its next run `select status, return_message from cron.job_run_details d join cron.job j using (jobid) where j.jobname = 'photo-sweeper' order by d.start_time desc limit 1;` says `succeeded`. Nothing calls the function while photos are off, because nothing is queued.

## Photo check (Google Cloud Vision)

`photo-process` sends each photo to Google Cloud Vision before anyone but its owner can see it. The first 1,000 photos a month are free, then about $3 per 1,000. The function stops at 200 photos in 24 hours (`VISION_DAILY_SCREENS` changes it), about $15 a month at most; photos past that wait for a person.

1. In the Google Cloud project that holds the Places key, enable the API: https://console.cloud.google.com/apis/library/vision.googleapis.com
2. Create an API key named `Paume photo check` and restrict it to **Cloud Vision API** only: https://console.cloud.google.com/apis/credentials
3. Paste it as the Edge Function secret `GOOGLE_VISION_API_KEY`: https://supabase.com/dashboard/project/zlysnuawurjepyfkcpwc/functions/secrets
4. Optional second limit: https://console.cloud.google.com/apis/api/vision.googleapis.com/quotas

Without the key nothing breaks: every photo is held for a person.

To check the key, run this in the SQL editor. `photo-sweeper` draws a picture, sends it through the same check, and stores nothing (about a third of a cent):

```sql
select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/photo-sweeper',
  body := '{"check":"photos"}'::jsonb,
  headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret',
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')),
  timeout_milliseconds := 60000);
```

A few seconds later, `select status_code, content from net._http_response order by id desc limit 1;` shows `"ok":true` and the result. `"ok":false` means Google did not answer: see the `photo-sweeper` log for its status.

## Word on the court (weekly court briefs)

A Monday job researches courts and writes the "Word on the court" brief on each court page (`docs/specs/court-briefs.md`). It needs an Anthropic API key.

1. Create a key in the Anthropic Console: https://console.anthropic.com/settings/keys (name it `paume-court-briefs`). Set a monthly spend limit of $60 under https://console.anthropic.com/settings/limits as a backstop.
2. Add it as the GitHub repository secret `ANTHROPIC_API_KEY`: https://github.com/salarjalinous/Paume/settings/secrets/actions/new
3. **Deploy database** with "Apply" checked (creates `court_briefs` and `brief_runs`).
4. Trial: Actions > Court briefs > Run workflow, kind `backfill`, limit `10`, dry run on. Read the printed briefs. Then run again with dry run off and limit blank for the first full backfill (about $19). After that it runs itself every Monday.
5. Optional: repository variable `BRIEF_MONTHLY_CAP_USD` changes the $60 cap.

## Google sign-in

One Google OAuth client of type Web application in a new Google Cloud project `Paume`. Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`. Paste the client id and secret into Supabase > Authentication > Providers > Google yourself. Publish the consent screen before launch (needs the privacy policy URL).

## Moderation

1. Resend: add the Paume domain, add its DNS records, create a sending key.
2. Supabase function secrets: `RESEND_API_KEY`, `MODERATION_EMAILS`, optionally `ALERT_FROM` (default `Paume Moderation <alerts@playpaume.com>`).
3. Make yourself a moderator in the SQL editor:
   `insert into public.moderators (user_id) select id from public.profiles where username = 'your_username';`

## Before TestFlight (Dec 27)

- App Store Connect record (done): name "Paume: Tennis Courts", bundle id `app.paume.mobile`, SKU `paume`, Apple ID `6847395775`. Still to add there: privacy policy and support URLs.
- Billing alerts on Supabase, Mapbox, PostHog, Expo.

## Website: playpaume.com on GitHub Pages

The privacy, terms, support, and guidelines pages live in `site/` and publish through `.github/workflows/site.yml` on every push to `main` that touches `site/**`, or by hand from the Actions tab (Publish site). Apple needs the privacy and support URLs before external TestFlight.

**Plan check first.** GitHub Pages for a private repository needs a paid plan (GitHub Pro or higher). On GitHub Free, Pages works only for public repositories. Check at https://github.com/settings/billing. If you stay on Free, see the alternatives in the website PR and skip this section.

1. **Verify the domain** (stops anyone else from claiming it on GitHub): https://github.com/settings/pages > Add a domain > `playpaume.com`. GitHub shows a TXT record. In Porkbun, add it: type `TXT`, host `_github-pages-challenge-salarjalinous`, answer the value GitHub shows. Click Verify once it resolves (minutes, up to 24 hours). Keep the record.
2. **Enable Pages:** https://github.com/salarjalinous/Paume/settings/pages > Build and deployment > Source: **GitHub Actions**.
3. **Publish:** Actions tab > Publish site > Run workflow (or merge a change under `site/`).
4. **Custom domain:** same Pages settings page > Custom domain: `playpaume.com` > Save. With Actions publishing this setting is what counts; `site/CNAME` is kept for reference and other hosts.
5. **Porkbun DNS:** porkbun.com > Domain Management > `playpaume.com` > DNS. If Porkbun added parking records (an `ALIAS` on the root or a wildcard `*` record pointing to its parking page), delete them; GitHub warns that wildcard records allow takeover. Leave the Google Workspace (`MX`, `TXT`) and Resend records alone. Add:

   | Type | Host | Answer |
   | --- | --- | --- |
   | A | (blank, the root) | `185.199.108.153` |
   | A | (blank) | `185.199.109.153` |
   | A | (blank) | `185.199.110.153` |
   | A | (blank) | `185.199.111.153` |
   | AAAA | (blank) | `2606:50c0:8000::153` |
   | AAAA | (blank) | `2606:50c0:8001::153` |
   | AAAA | (blank) | `2606:50c0:8002::153` |
   | AAAA | (blank) | `2606:50c0:8003::153` |
   | CNAME | `www` | `salarjalinous.github.io` |

   Values checked against GitHub's "Managing a custom domain for your GitHub Pages site" on 2026-12-15.
6. **HTTPS:** back in the Pages settings, wait for the DNS check to pass, then tick **Enforce HTTPS** once the certificate is ready.
7. **Check** https://playpaume.com/privacy, /terms, /support, and /guidelines, then add the privacy and support URLs in App Store Connect and on the Google OAuth consent screen.
8. **Before launch:** replace the `APP-STORE-LINK` placeholder on the home page and the share link pages, and add the registered copyright agent's address and phone to section 9 of the terms. The draft banners came off on 2026-12-28 (`docs/decisions.md`).
