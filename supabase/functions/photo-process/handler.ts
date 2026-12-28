// photo-process: turns an uploaded file into a photo (docs/specs/photos.md section 6, steps 4 to
// 8). The app calls it once the upload is done. In order: take the photo (once per upload), strip
// everything but the picture, make the thumbnail from that picture, screen it, and let the
// database decide (photo_process_finish): ready, or held for a person. Friends and the gallery can
// only ever see files that went through all of it.
import { BadJpeg, cleanJpeg, thumbnail } from '../_shared/jpeg.ts';
import type { Screen } from './vision.ts';

/** Photos screened in 24 hours before the rest wait for a person: about $15 a month at most. */
export const DAILY_SCREENS = 200;

export type Outcome = { state: string; gallery_state: string; note: string };
export type Begun = Outcome & { go: boolean; may_screen: boolean; full_path: string; thumb_path: string };

export interface ProcessDeps {
  userFromRequest(req: Request): Promise<{ id: string } | null>;
  /** photo_process_begin. Throws the raised code: no_photo, file_missing, photos_off. */
  begin(photoId: string, userId: string): Promise<Begun>;
  /** photo_process_undo: back to uploaded, so the app can ask again. */
  undo(photoId: string): Promise<void>;
  /** photo_process_reject: the file cannot be used and the row goes. */
  reject(photoId: string): Promise<void>;
  finish(
    photoId: string,
    userId: string,
    file: { width: number; height: number; bytes: number },
    screen: Screen | null,
  ): Promise<Outcome>;
  download(name: string): Promise<Uint8Array>;
  /** Writes a file over whatever is there, as image/jpeg. */
  overwrite(name: string, bytes: Uint8Array): Promise<void>;
  /** The screening result, or null when it could not be done. */
  screen(bytes: Uint8Array): Promise<Screen | null>;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CODES: Record<string, number> = { no_photo: 404, file_missing: 409, photos_off: 403 };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (error: string, status: number) => Response.json({ error }, { status });
const outcome = ({ state, gallery_state, note }: Outcome) => Response.json({ state, gallery_state, note });

export async function handleProcess(req: Request, deps: ProcessDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const user = await deps.userFromRequest(req);
  if (!user) return fail('unauthorized', 401);
  const body = await req.json().catch(() => null) as { photo_id?: unknown } | null;
  const id = body?.photo_id;
  if (typeof id !== 'string' || !UUID.test(id)) return fail('bad_request', 400);

  let photo: Begun;
  try {
    photo = await deps.begin(id, user.id);
  } catch (e) {
    const code = Object.keys(CODES).find((c) => message(e).includes(c));
    if (code) return fail(code, CODES[code]);
    throw e;
  }
  // Asked again: the answer it already has, and nothing is sent to Vision twice.
  if (!photo.go) return outcome(photo);

  let file: { bytes: Uint8Array; width: number; height: number };
  try {
    file = cleanJpeg(await deps.download(photo.full_path));
    const thumb = thumbnail(file);
    // Both are written over the uploads before the photo can be seen: the original with its
    // metadata, and any thumbnail the client sent, are gone.
    await deps.overwrite(photo.full_path, file.bytes);
    await deps.overwrite(photo.thumb_path, thumb);
  } catch (e) {
    if (e instanceof BadJpeg) {
      await deps.reject(id);
      return fail('bad_photo', 422);
    }
    // Storage was down. Nothing left this function, so the app may try again.
    console.error('photo-process: files failed', message(e));
    await deps.undo(id);
    return fail('try_again', 503);
  }

  const screen = photo.may_screen ? await deps.screen(file.bytes) : null;
  const size = { width: file.width, height: file.height, bytes: file.bytes.length };
  try {
    return outcome(await deps.finish(id, user.id, size, screen));
  } catch (e) {
    // The result was paid for: keep it if the database answers a second time. Otherwise the
    // photo stays in screening and photo-sweeper hands it to a person.
    console.error('photo-process: finish failed', message(e));
    return outcome(await deps.finish(id, user.id, size, screen));
  }
}
