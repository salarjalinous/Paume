#!/usr/bin/env bash
# Connects the Paume app and CI to the Paume service projects.
#
# Run from the repo root on your Mac:   bash scripts/connect-services.sh
#
# For each key it opens the page where the key lives, you copy it, and paste it
# here. Input is hidden and never written to disk or to the repo. Press Enter on
# an empty prompt to skip a key; run the script again later to fill it in.
# Re-running is safe: values are created or updated in place.

set -euo pipefail

SUPABASE_REF="zlysnuawurjepyfkcpwc"
SUPABASE_URL="https://${SUPABASE_REF}.supabase.co"
SUPABASE_POOLER_HOST="aws-2-us-east-1.pooler.supabase.com"
GITHUB_REPO="salarjalinous/Paume"
EAS_ENVS=(--environment development --environment preview --environment production)

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
open_page() { command -v open >/dev/null 2>&1 && open "$1" || echo "Open: $1"; }

# ask VAR "Prompt" "url" -> reads hidden input into VAR
ask() {
  local __var="$1" prompt="$2" url="$3" value
  [ -n "$url" ] && open_page "$url"
  printf '%s (Enter to skip): ' "$prompt"
  IFS= read -rs value
  echo
  printf -v "$__var" '%s' "$value"
}

eas_set() { # name value
  [ -z "$2" ] && { echo "  skipped $1"; return; }
  (cd app && npx --yes eas-cli@latest env:set --name "$1" --value "$2" \
    --visibility plaintext "${EAS_ENVS[@]}" --non-interactive >/dev/null)
  echo "  set $1 in EAS (development, preview, production)"
}

gh_set() { # name value
  [ -z "$2" ] && { echo "  skipped $1"; return; }
  if [ "$HAVE_GH" = 1 ]; then
    printf '%s' "$2" | gh secret set "$1" --repo "$GITHUB_REPO" >/dev/null
    echo "  set GitHub secret $1"
  else
    echo "  gh not available: add $1 by hand at https://github.com/${GITHUB_REPO}/settings/secrets/actions"
  fi
}

say "Checking tools"
command -v node >/dev/null || { echo "Install Node first (brew install node)."; exit 1; }
if ! (cd app && npx --yes eas-cli@latest whoami >/dev/null 2>&1); then
  echo "Signing in to Expo..."
  (cd app && npx --yes eas-cli@latest login)
fi
HAVE_GH=0
if command -v gh >/dev/null 2>&1; then
  gh auth status >/dev/null 2>&1 || gh auth login
  HAVE_GH=1
else
  echo "GitHub CLI not found. Install it with 'brew install gh' to set CI secrets automatically,"
  echo "or the script will tell you which ones to add by hand."
fi

say "1/3  App keys (public, go into the app build)"
eas_set EXPO_PUBLIC_SUPABASE_URL "$SUPABASE_URL"

echo "Supabase: copy the Publishable key (starts with sb_publishable_)."
ask SB_PUBLISHABLE "Supabase publishable key" "https://supabase.com/dashboard/project/${SUPABASE_REF}/settings/api-keys"
eas_set EXPO_PUBLIC_SUPABASE_ANON_KEY "$SB_PUBLISHABLE"

echo "Mapbox: copy the Default public token (starts with pk.)."
ask MAPBOX_TOKEN "Mapbox public token" "https://console.mapbox.com/account/access-tokens/"
eas_set EXPO_PUBLIC_MAPBOX_TOKEN "$MAPBOX_TOKEN"

echo "PostHog: switch to the Paume organization, then copy the Project API key (starts with phc_)."
ask POSTHOG_KEY "PostHog project API key" "https://us.posthog.com/settings/project-details"
eas_set EXPO_PUBLIC_POSTHOG_KEY "$POSTHOG_KEY"

say "2/3  CI secrets (server only, go into GitHub)"
gh_set SUPABASE_URL "$SUPABASE_URL"
gh_set SUPABASE_PROJECT_REF "$SUPABASE_REF"

echo "Supabase: copy the Secret key (starts with sb_secret_; click Reveal)."
ask SB_SECRET "Supabase secret key" "https://supabase.com/dashboard/project/${SUPABASE_REF}/settings/api-keys"
gh_set SUPABASE_SERVICE_ROLE_KEY "$SB_SECRET"

echo "Supabase: click 'Generate new token', name it 'Paume CI', copy it."
ask SB_TOKEN "Supabase access token" "https://supabase.com/dashboard/account/tokens"
gh_set SUPABASE_ACCESS_TOKEN "$SB_TOKEN"

echo "Supabase: click 'Reset database password', then Generate, then Copy. Save it in your password manager too."
ask DB_PASSWORD "Database password" "https://supabase.com/dashboard/project/${SUPABASE_REF}/database/settings"
if [ -n "$DB_PASSWORD" ]; then
  ENCODED="$(DB_PASSWORD="$DB_PASSWORD" node -e 'process.stdout.write(encodeURIComponent(process.env.DB_PASSWORD))')"
  gh_set SUPABASE_DB_URL "postgresql://postgres.${SUPABASE_REF}:${ENCODED}@${SUPABASE_POOLER_HOST}:5432/postgres"
else
  echo "  skipped SUPABASE_DB_URL"
fi

echo "Expo: click 'Create token', name it 'Paume CI', copy it."
ask EXPO_TOKEN "Expo access token" "https://expo.dev/accounts/salars-team/settings/access-tokens"
gh_set EXPO_TOKEN "$EXPO_TOKEN"

say "3/3  Done"
echo "Check: cd app && npx eas-cli@latest env:list --environment development"
echo "Next:  GitHub > Actions > Deploy database (Apply checked), then Seed courts."
