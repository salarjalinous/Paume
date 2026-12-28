// Strips, screens and files one uploaded photo (see handler.ts). Called by the photo's owner.
import { createClient } from '@supabase/supabase-js';

import { type Begun, DAILY_SCREENS, handleProcess, type Outcome } from './handler.ts';
import { screenWithVision } from './vision.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const files = () => admin.storage.from('court-photos');

/** Calls a database function; the raised code (no_photo and so on) is the error message. */
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

/** VISION_DAILY_SCREENS, or the default cost cap. */
function dailyScreens(): number {
  const n = Number(Deno.env.get('VISION_DAILY_SCREENS') || DAILY_SCREENS);
  return Number.isInteger(n) && n >= 0 ? n : DAILY_SCREENS;
}

Deno.serve((req) =>
  handleProcess(req, {
    async userFromRequest(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return null;
      const { data } = await admin.auth.getUser(jwt);
      return data.user ? { id: data.user.id } : null;
    },
    begin: async (id, userId) =>
      (await rpc<Begun[]>('photo_process_begin', { p_photo_id: id, p_user_id: userId, p_max_daily: dailyScreens() }))[
        0
      ],
    async undo(id) {
      await rpc('photo_process_undo', { p_photo_id: id });
    },
    async reject(id) {
      await rpc('photo_process_reject', { p_photo_id: id });
    },
    finish: async (id, userId, file, screen) =>
      (await rpc<Outcome[]>('photo_process_finish', {
        p_photo_id: id,
        p_user_id: userId,
        p_width: file.width,
        p_height: file.height,
        p_bytes: file.bytes,
        p_screen: screen,
      }))[0],
    async download(name) {
      const { data, error } = await files().download(name);
      if (error) throw new Error(`download: ${error.message}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async overwrite(name, bytes) {
      const { error } = await files().upload(name, bytes, { contentType: 'image/jpeg', upsert: true });
      if (error) throw new Error(`upload: ${error.message}`);
    },
    screen: (bytes) =>
      screenWithVision(
        bytes,
        Deno.env.get('GOOGLE_VISION_API_KEY') || undefined,
        (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }),
      ),
  })
);
