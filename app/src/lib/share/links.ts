/**
 * Share links on playpaume.com (docs/specs/app-structure.md, "Links"). iOS opens them in
 * the app through universal links (app.json `associatedDomains`, and
 * site/.well-known/apple-app-site-association); without the app, the site shows a page
 * that says what Paume is. Expo Router maps each path to a screen:
 *
 * | Link | Screen |
 * | --- | --- |
 * | /u/<code> | friend invite (`app/u/[code].tsx`) |
 * | /c/<court id> | court page (`app/c/[id].tsx` redirects to `court/[id]`) |
 * | /h/<code> | a planned hit (built by the hits task) |
 *
 * A link carries only a random invite code or a public court id: never a username, a
 * location, or anything about where someone is.
 */

export const SITE_ORIGIN = 'https://playpaume.com';

/** The invite code alphabet: lowercase, no 0, 1, i, l or o, 12 characters (the database checks the same). */
const INVITE_CODE = /^[23456789abcdefghjkmnpqrstuvwxyz]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A well-formed invite code in canonical (lowercase) form, or null. */
export function normalizeInviteCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toLowerCase();
  return INVITE_CODE.test(code) ? code : null;
}

/** A court id as the catalog stores it (a UUID, lowercase), or null. */
export function normalizeCourtId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toLowerCase();
  return UUID.test(id) ? id : null;
}

export const inviteUrl = (code: string): string => `${SITE_ORIGIN}/u/${code}`;
export const courtUrl = (courtId: string): string => `${SITE_ORIGIN}/c/${courtId}`;

export type ShareLink = { kind: 'invite'; code: string } | { kind: 'court'; courtId: string };

const HOSTS = new Set(['playpaume.com', 'www.playpaume.com']);

/**
 * Reads a Paume share link: https://playpaume.com/u/<code>, paume://u/<code>, or the
 * bare path /u/<code> (likewise /c/<id>). Anything else, including a malformed code or
 * a link to another site, is null.
 */
export function parseShareLink(url: string): ShareLink | null {
  const s = url.trim().split(/[?#]/)[0];
  let path: string;
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)(\/.*)?$/i.exec(s);
  if (m) {
    const scheme = m[1].toLowerCase();
    if (scheme === 'https' || scheme === 'http') {
      if (!HOSTS.has(m[2].toLowerCase())) return null;
      path = m[3] ?? '/';
    } else if (scheme === 'paume') {
      // Custom schemes carry the first segment where a host would be: paume://u/<code>.
      path = `/${m[2]}${m[3] ?? ''}`;
    } else {
      return null;
    }
  } else if (s.startsWith('/')) {
    path = s;
  } else {
    return null;
  }
  const parts = path.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const [kind, raw] = parts;
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (kind === 'u') {
    const code = normalizeInviteCode(value);
    return code ? { kind: 'invite', code } : null;
  }
  if (kind === 'c') {
    const courtId = normalizeCourtId(value);
    return courtId ? { kind: 'court', courtId } : null;
  }
  return null;
}
