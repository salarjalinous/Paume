#!/usr/bin/env bash
# Self-test for check-site.sh: the real site passes, and a copy with known
# problems fails with each problem named.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
site="$here/../site"
"$here/check-site.sh" "$site" >/dev/null

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp -r "$site/." "$tmp"
sed -i.bak 's#href="/terms/"#href="/nope/"#' "$tmp/index.html"
sed -i.bak 's#<title>Support | Paume</title>#<title></title>#' "$tmp/support/index.html"
sed -i.bak 's#/privacy/\#rights#/privacy/\#nothere#' "$tmp/support/index.html"
printf '\xe2\x80\x94\n' >> "$tmp/style.css"
sed -i.bak 's#"/c/\*", "comment"#"/x/*", "comment"#' "$tmp/.well-known/apple-app-site-association"
rm "$tmp/.well-known"/*.bak
rm "$tmp/CNAME" "$tmp"/*.bak "$tmp"/support/*.bak

if out="$("$here/check-site.sh" "$tmp" 2>&1)"; then
  echo "check-site.test: a broken site passed" >&2
  exit 1
fi
for want in 'missing CNAME' 'links to /nope/' 'support/index.html has no <title>' 'no id="nothere"' 'style.css contains an em dash' \
  'apple-app-site-association does not cover /c/*'; do
  if ! grep -qF "$want" <<<"$out"; then
    echo "check-site.test: expected \"$want\" in:" >&2
    echo "$out" >&2
    exit 1
  fi
done
echo "check-site.test: ok"
