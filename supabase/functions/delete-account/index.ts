import { createClient } from '@supabase/supabase-js';

import { handleDelete } from './handler.ts';

// Private bucket for optional court photos (docs/specs/checkin.md section 8). Until the
// photo task creates it, there is nothing to remove.
const PHOTO_BUCKET = 'court-photos';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) =>
  handleDelete(req, {
    async userFromRequest(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return null;
      const { data } = await admin.auth.getUser(jwt);
      return data.user ? { id: data.user.id } : null;
    },
    async listPhotos(userId) {
      const { data, error } = await admin.storage.from(PHOTO_BUCKET).list(userId, { limit: 1000 });
      if (error && /not found/i.test(error.message)) return [];
      if (error) throw new Error(error.message);
      return (data ?? []).map((f) => `${userId}/${f.name}`);
    },
    async removePhotos(paths) {
      const { error } = await admin.storage.from(PHOTO_BUCKET).remove(paths);
      if (error) throw new Error(error.message);
    },
    async deleteUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw new Error(error.message);
    },
  })
);
