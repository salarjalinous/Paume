import { alertModerators } from '@/lib/social/api';
import { getSupabase } from '@/lib/supabase';

import { photoErrorCopy, type PhotoReportReason } from './copy';
import type {
  FriendPhoto,
  GalleryPhoto,
  MyPhoto,
  PhotoKind,
  PhotoNote,
  PhotoOptions,
  PhotoSource,
} from './types';

/**
 * Photos client (docs/specs/photos.md section 5). The tables are closed: every read and write is
 * a database function that acts only as the signed-in player, and files live in private buckets
 * behind links that last an hour. The server decides who sees what; the app adds nothing to it.
 */

export const PHOTO_BUCKET = 'court-photos';
export const GALLERY_BUCKET = 'court-gallery';
/** A takedown works within the hour (section 4.4). */
export const LINK_SECONDS = 3600;
/** The database functions read at most this many check-ins a call. */
const BATCH = 200;

/** `code` is one of the server's fixed codes, or `offline`; the message is ready to show. */
export class PhotoError extends Error {
  constructor(readonly code: string) {
    super(photoErrorCopy(code));
  }
}

const CODES = [
  'photos_off',
  'not_eligible',
  'window_closed',
  'venue_forbids',
  'already_has_photo',
  'rate_limited',
  'no_checkin',
  'not_gallery_eligible',
  'no_photo',
  'file_missing',
  'bad_photo',
  'try_again',
];

export function errorCode(message: string): string {
  const code = CODES.find((c) => message.includes(c));
  if (code) return code;
  if (/too many/.test(message)) return 'rate_limited';
  return /sign in first/.test(message) ? 'sign_in' : 'offline';
}

function db() {
  const supabase = getSupabase();
  if (!supabase) throw new PhotoError('sign_in');
  return supabase;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new PhotoError(errorCode(error.message));
  return data as T;
}

// Links -------------------------------------------------------------------------------------

const links = new Map<string, { url: string; until: number }>();
/** Links are used again for this long, so a list that reloads does not download its photos again. */
const REUSE_MS = (LINK_SECONDS - 600) * 1000;

/** Links for the files this player may read, by path. A file that is gone or not theirs is left out. */
export async function signedUrls(bucket: string, paths: readonly (string | null)[]): Promise<Map<string, string>> {
  const now = Date.now();
  const out = new Map<string, string>();
  const ask: string[] = [];
  for (const p of new Set(paths)) {
    if (!p) continue;
    const kept = links.get(`${bucket}/${p}`);
    if (kept && kept.until > now) out.set(p, kept.url);
    else ask.push(p);
  }
  if (!ask.length) return out;
  const { data, error } = await db().storage.from(bucket).createSignedUrls(ask, LINK_SECONDS);
  if (error) throw new PhotoError('offline');
  for (const d of data ?? []) {
    if (!d.signedUrl || !d.path || d.error) continue;
    out.set(d.path, d.signedUrl);
    links.set(`${bucket}/${d.path}`, { url: d.signedUrl, until: now + REUSE_MS });
  }
  return out;
}

/** The full-size photo, asked for only when someone opens it. */
export async function fullUrl(bucket: string, path: string | null): Promise<string | null> {
  if (!path) return null;
  return (await signedUrls(bucket, [path])).get(path) ?? null;
}

/**
 * A path only reaches this list from the server's answer to the signed-in player, so a link made
 * for one account is never shown to another. For tests.
 */
export function forgetLinksForTests(): void {
  links.clear();
}

// Reads -------------------------------------------------------------------------------------

type OptionRow = {
  checkin_id: string;
  venue_forbids: boolean;
  court_camera: boolean;
  court_library: boolean;
  me_camera: boolean;
  me_library: boolean;
  gallery: boolean;
};

const kinds = (court: boolean, me: boolean): PhotoKind[] => [
  ...(court ? (['court'] as const) : []),
  ...(me ? (['me'] as const) : []),
];

/** What can still go on each check-in. No entry: photos are off, not for this player, or too late. */
export async function loadPhotoOptions(checkinIds: readonly string[]): Promise<Map<string, PhotoOptions>> {
  if (!checkinIds.length) return new Map();
  const rows = (await rpc<OptionRow[] | null>('photo_options', { p_checkin_ids: checkinIds.slice(0, BATCH) })) ?? [];
  return new Map(
    rows.map((r) => [
      r.checkin_id,
      {
        checkinId: r.checkin_id,
        venueForbids: r.venue_forbids,
        camera: kinds(r.court_camera, r.me_camera),
        library: kinds(r.court_library, r.me_library),
        gallery: r.gallery,
      },
    ]),
  );
}

type FileRow = { full_path: string | null; thumb_path: string | null; width: number | null; height: number | null };
type MyRow = FileRow & {
  photo_id: string;
  checkin_id: string;
  kind: PhotoKind;
  source: PhotoSource;
  state: MyPhoto['state'];
  share_friends: boolean;
  gallery_opt_in: boolean;
  gallery_state: MyPhoto['galleryState'];
};

const file = (r: FileRow, urls: Map<string, string>) => ({
  width: r.width,
  height: r.height,
  thumbUrl: (r.thumb_path && urls.get(r.thumb_path)) || null,
  fullPath: r.full_path,
});

/**
 * The player's own photos, every state but an unfinished upload (which goes away by itself).
 * A photo held before the server got to it has no thumbnail yet, so the original stands in.
 */
export async function loadMyPhotos(checkinIds: readonly string[] | null): Promise<MyPhoto[]> {
  if (checkinIds && !checkinIds.length) return [];
  const all = (await rpc<MyRow[] | null>('my_photos', { p_checkin_ids: checkinIds?.slice(0, BATCH) ?? null })) ?? [];
  const rows = all.filter((r) => r.state !== 'uploading').map((r) => (r.width ? r : { ...r, thumb_path: r.full_path }));
  const urls = await signedUrls(PHOTO_BUCKET, rows.map((r) => r.thumb_path));
  return rows.map((r) => ({
    ...file(r, urls),
    id: r.photo_id,
    checkinId: r.checkin_id,
    kind: r.kind,
    source: r.source,
    state: r.state,
    shareFriends: r.share_friends,
    galleryOptIn: r.gallery_opt_in,
    galleryState: r.gallery_state,
  }));
}

/** Photos on friends' check-ins the player can already see. A photo with no link is left out. */
export async function loadFriendPhotos(checkinIds: readonly string[]): Promise<FriendPhoto[]> {
  if (!checkinIds.length) return [];
  type Row = FileRow & { photo_id: string; checkin_id: string; kind: PhotoKind };
  const rows: Row[] = [];
  for (let i = 0; i < checkinIds.length; i += BATCH) {
    rows.push(...((await rpc<Row[] | null>('friends_photos', { p_checkin_ids: checkinIds.slice(i, i + BATCH) })) ?? []));
  }
  const urls = await signedUrls(PHOTO_BUCKET, rows.map((r) => r.thumb_path));
  return rows
    .map((r) => ({ ...file(r, urls), id: r.photo_id, checkinId: r.checkin_id, kind: r.kind }))
    .filter((p) => p.thumbUrl);
}

/** A court's public photos, newest month first. Works signed out. */
export async function loadCourtGallery(courtId: string): Promise<GalleryPhoto[]> {
  type Row = FileRow & { gallery_id: string; month: string };
  const rows = (await rpc<Row[] | null>('court_gallery', { p_court_id: courtId })) ?? [];
  if (!rows.length) return [];
  const urls = await signedUrls(GALLERY_BUCKET, rows.map((r) => r.thumb_path));
  return rows.map((r) => ({ ...file(r, urls), id: r.gallery_id, month: r.month })).filter((p) => p.thumbUrl);
}

// Writes ------------------------------------------------------------------------------------

export type AddPhoto = {
  checkinId: string;
  kind: PhotoKind;
  source: PhotoSource;
  shareFriends: boolean;
  gallery: boolean;
  /** The resized photo with its metadata already stripped (prepare.ts). */
  bytes: Uint8Array;
};

/** A photo on its way: kept between tries, so a retry carries on instead of starting again. */
export type Upload = { photoId: string; path: string; startedAt: number; sent: boolean };

/** The server takes the file for 15 minutes after start_photo; past this the retry starts over. */
const RESUME_MS = 10 * 60_000;

/**
 * Adds a photo: start_photo opens a slot, the file goes to private storage, and photo-process
 * strips, screens and files it. Nobody else can see it before all three are done. On a failure the
 * caller keeps `resume` (filled in as it goes) and passes it again.
 */
export async function addPhoto(p: AddPhoto, resume: { current: Upload | null }): Promise<PhotoNote> {
  let up = resume.current;
  if (!up || Date.now() - up.startedAt > RESUME_MS) {
    const rows = await rpc<{ photo_id: string; full_path: string }[]>('start_photo', {
      p_checkin_id: p.checkinId,
      p_kind: p.kind,
      p_source: p.source,
      p_share_friends: p.shareFriends,
      p_gallery: p.gallery,
    });
    if (!rows?.[0]) throw new PhotoError('offline');
    up = { photoId: rows[0].photo_id, path: rows[0].full_path, startedAt: Date.now(), sent: false };
    resume.current = up;
  }
  if (!up.sent) {
    const { error } = await db()
      .storage.from(PHOTO_BUCKET)
      // A copy, so the body is exactly the photo and never a larger buffer around it.
      .upload(up.path, p.bytes.slice().buffer as ArrayBuffer, { contentType: 'image/jpeg', upsert: false });
    // "Already exists": the file arrived and only the answer was lost.
    if (error && !/exists|duplicate/i.test(error.message)) throw new PhotoError('offline');
    up.sent = true;
  }
  const { data, error } = await db().functions.invoke('photo-process', { body: { photo_id: up.photoId } });
  if (error) {
    const code = await functionErrorCode(error);
    // The slot is gone or its file never landed: the next try starts from the beginning.
    if (code === 'no_photo' || code === 'bad_photo' || code === 'file_missing') resume.current = null;
    throw new PhotoError(code);
  }
  resume.current = null;
  const note = (data as { note?: PhotoNote } | null)?.note;
  return note === 'ok' || note === 'face_found' ? note : 'held_for_review';
}

/** The code photo-process put in its answer. supabase-js hands the response over as `context`. */
async function functionErrorCode(error: unknown): Promise<string> {
  const context = (error as { context?: { json?: () => Promise<unknown> } }).context;
  if (typeof context?.json !== 'function') return 'offline';
  const body = (await context.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' ? errorCode(body.error) : 'offline';
}

export const setPhotoSharing = (photoId: string, change: { shareFriends?: boolean; gallery?: boolean }) =>
  rpc<void>('set_photo_sharing', {
    p_photo_id: photoId,
    p_share_friends: change.shareFriends ?? null,
    p_gallery: change.gallery ?? null,
  });

export const deletePhoto = (photoId: string) => rpc<void>('delete_photo', { p_photo_id: photoId });

/** Reports a friend's photo or a gallery photo, then nudges moderators. */
export async function reportPhoto(id: string, reason: PhotoReportReason): Promise<void> {
  const { error } = await db().rpc('report_content', { p_kind: 'photo', p_target: id, p_reason: reason });
  if (error) {
    throw new Error(
      /too many report/.test(error.message)
        ? 'You have sent a lot of reports today. Email hello@playpaume.com if it is urgent.'
        : photoErrorCopy('offline'),
    );
  }
  alertModerators();
}
