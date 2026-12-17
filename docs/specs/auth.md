# Sign-in, terms and account deletion

Status: v1, 2026-12-16 (founder approval 2026-12-16 18:03Z after the counsel review). Owner: backend-engineer (functions, database), mobile-engineer (app). Google sign-in setup is in `google-sign-in.md`; the Friends gate is in `social-safety.md` section 2; the deletion cascade is in `docs/privacy/data-map.md`, Deletion.

## 1. Sign-in

Sign in with Apple (iPhone) and Google (iPhone and Android), on `app/src/app/sign-in.tsx`. Under the buttons: "By continuing, you agree to the Terms of use and the Privacy policy.", both links to playpaume.com. Paume asks Apple for no name and no email.

## 2. Terms

| Step | What happens | Where |
| --- | --- | --- |
| Sign-in succeeds | The app reads `current_terms_version()` and the profile's `terms_version`; when they differ it calls `accept_terms(current)`, which sets `terms_version` and `terms_accepted_at`. The age band is never touched. A failure is silent: the launch check asks instead | `lib/legal/terms.ts` (`recordTermsAtSignIn`) |
| Next launch, version changed | Once per launch, for an account signed in at launch whose `terms_version` is not current: a short modal, "We updated our terms", with both links, "I agree" (records the current version) and "Sign out". Swiping it away is off | `components/legal/terms-check.tsx`, `app/terms-update.tsx` |
| Friends gate | Asks the age (unchanged rules); shows the community rules as a reminder; asks for agreement only when the current version is missing (an account from before this change) | `app/friends/gate.tsx` |

The version is the server's (`current_terms_version`, a migration bumps it), so a new version needs no app release. `social_eligible` still requires the current version.

## 2a. Age (founder decision 2026-12-17: 13+ app, 18+ for public and social features)

| Step | What happens | Where |
| --- | --- | --- |
| Sign-in succeeds, no age band | Before the username: "Your age", asked once. iOS 26+: Declared Age Range only ("Share my age range", "Try again", "Not now" after a decline). Elsewhere: birth year, worked out on the phone; the year someone turns 13 or 18 asks about the birthday. Saved with `set_age_band` (only lowered later). Sign out is the other way out | `app/sign-in.tsx`, `app/age.tsx`, `components/age/age-question.tsx` |
| Next launch, no age band | Once per launch, for an account signed in at launch: the same screen; it hands over to the terms screen when that is due too. Not asked again on a phone where the person chose "Not now" | `components/legal/terms-check.tsx`, `lib/age/asked.ts` |
| Under 13 | `set_age_band('under_13')` queues the deletion; the app calls delete-account, signs out and says "Paume is for people 13 and over. We have deleted this account." | `lib/age/under-13.ts` |
| 13 to 17 | The account stays. A short note: Friends, hits and tips are for 18 and over; no analytics, no streak reminders | `app/age.tsx` |
| 18 and over | On to the username, the terms update, or where the person was going (`next`) | `app/age.tsx` |

The band is read once per account and shared (`lib/age/band.ts`); `setAgeBand` updates it at once, so Friends hides and analytics stop without a reload. Sign-in providers and auth are unchanged. Teen rules: `docs/specs/social-safety.md`, Teens.

## 3. Deletion

In-app: Stadium, settings, Delete account, one confirm. `delete-account` records the request (`account_deletion_begin`), honors legal holds, sweeps photos, deletes the auth user (rows cascade), and sweeps again. pg_cron finishes queued requests every 10 minutes.

### Sign in with Apple revocation (Apple TN3194; Sign in with Apple REST API)

1. The app checks the session's identities. For an Apple account it runs Sign in with Apple once more (no scopes) to get a fresh `authorizationCode`, and sends `{ "apple_authorization_code": "..." }` with the request. Canceling or an error sends no code; deletion still runs.
2. `delete-account` builds a client secret: a JWT signed ES256 with the Sign in with Apple key, header `alg ES256`, `kid` = `APPLE_SIGNIN_KEY_ID`; claims `iss` = `APPLE_TEAM_ID`, `iat`, `exp` 5 minutes later, `aud https://appleid.apple.com`, `sub` = `APPLE_SIGNIN_CLIENT_ID` (the bundle id).
3. It posts `client_id`, `client_secret`, `code`, `grant_type=authorization_code` to `https://appleid.apple.com/auth/token` (no `redirect_uri`: native sign-in sends none), checks that the returned `id_token`'s `sub` is the account's Apple identity, and posts `client_id`, `client_secret`, `token` (the refresh token, else the access token), `token_type_hint` to `https://appleid.apple.com/auth/revoke`. Each call times out after 8 seconds.
4. Then it deletes as before. A held account is revoked at once (the code expires in minutes) and kept until the hold ends.
5. Nothing is stored. Codes, tokens and the client secret are never logged; only the outcome and Apple's error code are.
6. Every outcome is counted per New York day in `ops_counts`: `apple_revoke_revoked`, `apple_revoke_failed`, `apple_revoke_not_configured`, `apple_revoke_no_code`, `apple_revoke_mismatch`. The response carries `apple_revoked`; when false the app says: "To also remove Paume from your Apple Account, open Settings on your iPhone, tap your name, tap Sign in with Apple, choose Paume, then tap Delete."
7. Not revoked: queued deletions run by pg_cron (a hold that ended, a run that failed halfway, an under-13 answer) and the under-13 path in the Friends gate, which have no code. TN3194 allows this when no token is held: the data is deleted and the person can remove Paume in Settings.

Secrets (Supabase, Edge Functions, `delete-account`): `APPLE_TEAM_ID` (exists), `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY` (the whole .p8 file, newlines kept or written as `\n`), `APPLE_SIGNIN_CLIENT_ID` (the bundle id, `app.paume.mobile`). Missing any: deletion runs and counts `apple_revoke_not_configured`.

Check: `select * from ops_counts order by day desc;` in the SQL editor.
