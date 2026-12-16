/**
 * Screen names are route patterns such as `court/[id]`, never the values in them
 * (a court id, a check-in id). Built from Expo Router segments, which are file
 * names, so params never appear; anything that does not look like a file name is
 * replaced as a second guard.
 */
const STATIC_SEGMENT = /^\+?[a-z][a-z-]*$/;
const PARAM_SEGMENT = /^\[{1,2}(\.\.\.)?[A-Za-z]+\]{1,2}$/;

function isGroup(segment: string): boolean {
  return segment.startsWith('(') && segment.endsWith(')');
}

export function screenName(segments: readonly string[]): string {
  const parts = segments
    .filter((s) => s && !isGroup(s))
    .map((s) => (STATIC_SEGMENT.test(s) || PARAM_SEGMENT.test(s) ? s : '[param]'));
  return parts.length ? parts.join('/') : 'index';
}

/** Share links (`/u/<code>`, `/c/<id>`, `/h/<code>`): the segment after these is always a value. */
const SHARE_PREFIXES = new Set(['u', 'c', 'h']);

/**
 * Same guard for a name given as a path, e.g. PostHog's `$screen_name`. An invite code
 * can be all letters and look like a file name, so the segment after a share prefix is
 * always replaced.
 */
export function safeScreenName(name: string): string {
  const segments = name.split(/[?#]/)[0].split('/');
  const first = segments.findIndex((s) => s !== '');
  if (first >= 0 && SHARE_PREFIXES.has(segments[first]) && segments[first + 1] && !PARAM_SEGMENT.test(segments[first + 1])) {
    segments[first + 1] = '[param]';
  }
  return screenName(segments);
}
