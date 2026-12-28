#!/usr/bin/env bash
# Checks the static site in site/ before it ships (run by CI).
#   1. Every required page exists and has a non-empty <title>.
#   2. Every internal link (href or src starting with /) resolves to a file, and
#      any #fragment names an id on the target page.
#   3. No em dashes anywhere in site/.
#   4. The universal links file (.well-known/apple-app-site-association) is valid JSON,
#      names the app (ZKUZMVC2NY.app.paume.mobile), and covers /u/*, /c/* and /h/*.
#   5. The privacy policy keeps a section for everything the app stores or sends
#      (docs/privacy/data-map.md).
#   6. No page has a draft banner or an unfilled [Placeholder], and the terms and privacy
#      policy name who runs Paume.
# Usage: scripts/check-site.sh [site-dir]
set -euo pipefail

SITE="${1:-$(cd "$(dirname "$0")/.." && pwd)/site}"
errors=0
fail() {
  echo "check-site: $*" >&2
  errors=$((errors + 1))
}

[ -d "$SITE" ] || { echo "check-site: no site directory at $SITE" >&2; exit 1; }

required=(index.html privacy/index.html terms/index.html support/index.html guidelines/index.html 404.html style.css CNAME
  .nojekyll .well-known/apple-app-site-association u/index.html c/index.html)
for f in "${required[@]}"; do
  [ -f "$SITE/$f" ] || fail "missing $f"
done

if [ -f "$SITE/CNAME" ] && [ "$(tr -d '[:space:]' < "$SITE/CNAME")" != "playpaume.com" ]; then
  fail "CNAME should contain playpaume.com"
fi

# Maps a site path like /privacy/ or /style.css to a file, or prints nothing.
resolve() {
  local path="$1"
  case "$path" in
    */) if [ -f "$SITE${path}index.html" ]; then echo "$SITE${path}index.html"; fi ;;
    *)
      if [ -f "$SITE$path" ]; then
        echo "$SITE$path"
      elif [ -f "$SITE$path.html" ]; then
        echo "$SITE$path.html"
      elif [ -f "$SITE$path/index.html" ]; then
        echo "$SITE$path/index.html"
      fi
      ;;
  esac
  return 0
}

while IFS= read -r -d '' page; do
  rel="${page#"$SITE"/}"
  title="$(tr '\n' ' ' < "$page" | sed -n 's:.*<title>\([^<]*\)</title>.*:\1:p' | sed 's/^ *//; s/ *$//')"
  [ -n "$title" ] || fail "$rel has no <title>"

  while IFS= read -r link; do
    target="${link%%\?*}"
    frag=""
    case "$target" in
      *'#'*) frag="${target#*#}"; target="${target%%#*}" ;;
    esac
    if [ -z "$target" ]; then
      file="$page"
    else
      file="$(resolve "$target")"
      if [ -z "$file" ]; then
        fail "$rel links to $link, which does not exist"
        continue
      fi
    fi
    if [ -n "$frag" ] && ! grep -q "id=\"$frag\"" "$file"; then
      fail "$rel links to $link, but there is no id=\"$frag\" there"
    fi
  done < <(grep -oE '(href|src)="(/[^/"][^"]*|/|#[^"]+)"' "$page" | sed -E 's/^(href|src)="//; s/"$//')
done < <(find "$SITE" -name '*.html' -print0)

AASA="$SITE/.well-known/apple-app-site-association"
if [ -f "$AASA" ]; then
  if ! aasa_problem="$(python3 - "$AASA" <<'PY'
import json, sys
def problem(msg):
    print(msg)
    sys.exit(1)
try:
    data = json.load(open(sys.argv[1]))
except ValueError as e:
    problem(f"is not valid JSON ({e})")
details = data.get("applinks", {}).get("details", [])
ours = [d for d in details if "ZKUZMVC2NY.app.paume.mobile" in d.get("appIDs", [])]
if not ours:
    problem("does not name ZKUZMVC2NY.app.paume.mobile in appIDs")
paths = {c.get("/") for d in ours for c in d.get("components", [])}
missing = [p for p in ("/u/*", "/c/*", "/h/*") if p not in paths]
if missing:
    problem("does not cover " + ", ".join(missing))
PY
)"; then
    fail ".well-known/apple-app-site-association $aasa_problem"
  fi
fi

# 5. The privacy policy: every feature that stores or sends personal data has its section.
# Add an id here when the data map gains a feature.
PRIVACY="$SITE/privacy/index.html"
if [ -f "$PRIVACY" ]; then
  for id in checkins map ratings tips photos rankings saved hits sharing friends invites reports notifications \
    planning-notifications permit-wallet analytics providers retention delete; do
    grep -q "id=\"$id\"" "$PRIVACY" || fail "privacy/index.html has no #$id section"
  done
  grep -q 'Google Cloud Vision' "$PRIVACY" || fail "privacy/index.html does not name Google Cloud Vision (photo check)"
  grep -q 'Expo' "$PRIVACY" || fail "privacy/index.html does not name Expo (push notifications)"
fi

# 6. Published pages are final: no draft banner, no [Agent name] style placeholder, and the
# operator (docs/decisions.md, 2026-12-28) is named on both legal pages.
while IFS= read -r -d '' page; do
  rel="${page#"$SITE"/}"
  if grep -qiE 'class="draft"|draft pending|DRAFT-NOTICE' "$page"; then fail "$rel has a draft banner"; fi
  if grep -qE '\[[A-Z][A-Za-z ]+\]' "$page"; then fail "$rel has an unfilled placeholder"; fi
done < <(find "$SITE" -name '*.html' -print0)
for f in terms/index.html privacy/index.html; do
  if [ -f "$SITE/$f" ] && ! grep -qF '<strong>Salar Jalinous</strong>, doing business as Paume' "$SITE/$f"; then
    fail "$f does not name the operator"
  fi
done

if grep -rl $'\xe2\x80\x94' "$SITE" >/dev/null 2>&1; then
  while IFS= read -r f; do fail "${f#"$SITE"/} contains an em dash"; done < <(grep -rl $'\xe2\x80\x94' "$SITE")
fi

if [ "$errors" -gt 0 ]; then
  echo "check-site: $errors problem(s)" >&2
  exit 1
fi
echo "check-site: ok ($(find "$SITE" -name '*.html' | wc -l | tr -d ' ') pages)"
