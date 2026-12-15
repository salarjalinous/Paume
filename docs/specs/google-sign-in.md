# Google sign-in

Status: launch spec, 2026-12-15. Owner: backend-engineer (Supabase), mobile-engineer (app). Kept for launch by the founder on 2026-12-15 (`docs/decisions.md`). It is an auth change, so the linking choice in section 5 needs Salar's yes. Steps checked against the Supabase Google and identity linking guides and Google's brand verification page on 2026-12-15. Dates are in `docs/specs/photos.md` section 14.

## 1. Goal

"Continue with Google" works on iPhone beside Sign in with Apple (guideline 4.8 is already met by Apple), and on Android later, with Paume's name on Google's consent screen.

## 2. What is already built

| Piece | Where | State |
| --- | --- | --- |
| Browser flow: Supabase OAuth with PKCE in `ASWebAuthenticationSession`, redirect `paume://auth/callback`, code swapped for a session, fixed error copy | `app/src/lib/auth/google.ts` | Done, tested in `app/src/lib/__tests__/google.test.ts` |
| "Continue with Google" button on iOS and Android | `app/src/app/sign-in.tsx` | Done |
| Redirect URL `paume://auth/callback` in Supabase URL configuration | Supabase dashboard | Done (`docs/setup.md`) |
| Google provider in Supabase | Supabase dashboard | **Off**: no Google Cloud OAuth client exists yet |

No native Google SDK, by design (decision inherited 2026-12-14): the free iOS SDK cannot pass a nonce, and the browser flow needs none.

## 3. Client types

| Client type | Needed? | Why |
| --- | --- | --- |
| **Web application** | **Yes, the only one** | Supabase runs the OAuth exchange on its callback URL; the app only opens the browser sheet |
| iOS | No | Only for the native Google Sign-In SDK with `signInWithIdToken`, which would also need Supabase's "Skip nonce checks". We chose the browser flow to avoid that |
| Android | No | The same web flow runs in Custom Tabs |

## 4. Founder steps

### Google Cloud (about 30 minutes, plus Google's review)

1. Create a project named `Paume` (no billing needed): https://console.cloud.google.com/projectcreate
2. Open Google Auth Platform and click Get started: https://console.cloud.google.com/auth/overview. App name `Paume`, user support email `hello@playpaume.com`, audience **External**, contact email `hello@playpaume.com`.
3. Branding: https://console.cloud.google.com/auth/branding. Logo: the app icon as a 120 x 120 PNG. Home page `https://playpaume.com/`. Privacy policy `https://playpaume.com/privacy/`. Terms `https://playpaume.com/terms/`. Authorized domains: `playpaume.com` first, then `supabase.co` (the callback's domain).
4. Prove you own `playpaume.com` in Google Search Console with the same Google account (a DNS TXT record at Porkbun): https://search.google.com/search-console
5. Data access: https://console.cloud.google.com/auth/scopes. Add only `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. These are non-sensitive, so no scope review.
6. Create the client: https://console.cloud.google.com/auth/clients/create. Type **Web application**, name `Supabase (Paume)`. Authorized JavaScript origins: leave empty. Authorized redirect URIs: `https://zlysnuawurjepyfkcpwc.supabase.co/auth/v1/callback` (copy it from the Supabase Google provider page to be sure). Create, then copy the client ID and secret straight into a password manager; Google may not show the secret again. Never commit either.
7. Audience: https://console.cloud.google.com/auth/audience. While the app is in Testing, only listed test users can sign in, so add yourself now. Click **Publish app** before the external beta (Dec 22).
8. Brand verification: https://console.cloud.google.com/auth/verification. Submit. Google says it usually takes 2 to 3 business days. If Google asks about `supabase.co`, reply that Supabase is the authentication provider that hosts the callback. Until verified, Google's screen names the Supabase project domain instead of Paume.

### Supabase (5 minutes)

1. Providers, Google: https://supabase.com/dashboard/project/zlysnuawurjepyfkcpwc/auth/providers. Enable, paste the client ID and secret. Leave "Skip nonce checks" off and "Authorized Client IDs" empty (both are for native SDKs). Save.
2. Confirm `paume://auth/callback` is still listed: https://supabase.com/dashboard/project/zlysnuawurjepyfkcpwc/auth/url-configuration
3. Only if Salar approves section 5 option B: turn on "Allow manual linking" on the providers page.

If brand verification stalls, the alternative is a Supabase custom domain (for example `auth.playpaume.com`), which needs the Pro plan ($25 a month) plus the custom domain add-on ($10 a month). Not recommended unless Google refuses.

## 5. Same person, Apple and Google

Supabase links identities automatically only when they share the same email. Paume's Apple sign-in asks Apple for no email (`requestedScopes: []`), so Apple accounts usually have none, and a player who signed up with Apple and later taps Google gets a second, empty account and the username screen. Asking Apple for email would not fix it reliably either, because many players choose Hide My Email.

| Option | What | Cost | Recommendation |
| --- | --- | --- | --- |
| A | On the username screen of a brand-new account: "Played on Paume before? You may have used Apple. Sign out and try it." with a sign-out button | Copy and one button | **Launch** |
| B | Account, Sign-in methods: "Add Google" or "Add Apple" with Supabase `linkIdentity()` (manual linking, beta). Fails if that Google or Apple login already has its own Paume account; we then say so and do not merge | One screen, one setting, auth change | After launch, or before Jan 3 only if photos are on schedule |
| C | Merge two existing accounts (check-ins, ratings, photos) | Data migration per merge, support load | No |

Option A is copy only. Option B is an auth change: Salar's yes needed before building.

## 6. Edge cases

| Case | Behavior |
| --- | --- |
| Player closes the sheet | `canceled`, no error |
| Player denies consent | Fixed copy "Google did not finish signing you in. Try again." |
| Google account with a Workspace policy blocking third-party apps | Same fixed copy |
| Consent screen still in Testing | Only test users can sign in; publish before Dec 22 |
| Account deletion | `delete-account` removes the auth user and every identity; a later Google sign-in starts a fresh account |
| Google name and photo URL | Stored by Supabase Auth in `raw_user_meta_data`, never shown (already in the data map) |
| Google broken during App Review | PostHog flag `hide-google-signin` hides the button on next launch; Apple remains |

## 7. Tests

1. Existing: `google.test.ts` (redirect parsing, success, cancel, fixed error copy, provider off).
2. New Jest: sign-in screen shows Apple and Google on iOS, Google only on Android; `hide-google-signin` hides Google and fails open like `hide-social-tab` (`app/src/lib/flags/social.ts`).
3. New Jest: option A hint shows only for an account with no username created in the last 10 minutes.
4. Remove the dead `next === 'camera'` routes left from Fuit in `sign-in.tsx` and `choose-username.tsx` (or point them at the photo sheet), with a test.
5. Manual on the TestFlight build, recorded in the beta log: new Google account to username screen; returning Google account straight in; cancel; deny; consent screen shows "Paume" after verification; delete account then sign in again gives a fresh account; Apple then Google on one phone shows the option A hint.

## 8. Tasks (agent-sized)

| # | Task | Owner | Files | Tests | Depends on | Parallel |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Google Cloud and Supabase steps (section 4) | Salar | none | Manual sign-in on staging | none | yes |
| G2 | Kill switch, option A hint, dead route cleanup | mobile-engineer | `app/src/lib/flags/google.ts`, `app/src/app/sign-in.tsx`, `app/src/app/choose-username.tsx` | Jest (section 7 items 2 to 4) | none | yes |
| G3 | Data map and privacy policy: Google as a sign-in provider (already listed; confirm wording) | privacy-engineer | `docs/privacy/data-map.md`, `site/privacy/index.html` | `scripts/check-site.sh` | none | yes |
| G4 | Manual test pass on TestFlight | verification-engineer | beta log | Section 7 item 5 | G1, build | after |
