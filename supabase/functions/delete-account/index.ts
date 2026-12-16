import { createClient } from '@supabase/supabase-js';

import { handleDelete } from './handler.ts';

// Private bucket for check-in photos (docs/specs/photos.md section 4.4 and section 9
// item 7): originals and friends copies, flat under the owner's id.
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
    async begin(userId) {
      const { data, error } = await admin.rpc('account_deletion_begin', { p_user_id: userId });
      if (error) throw new Error(error.message);
      return data as 'ok' | 'held' | 'gone';
    },
    async cronSecretOk(secret) {
      const { data, error } = await admin.rpc('cron_secret_ok', { p_secret: secret });
      if (error) throw new Error(`cron_secret_ok: ${error.message}`);
      return data === true;
    },
    async due(limit) {
      const { data, error } = await admin.rpc('account_deletions_due', { p_limit: limit });
      if (error) throw new Error(error.message);
      return (data ?? []) as string[];
    },
    async evidencePaths(userId) {
      const { data, error } = await admin.rpc('account_evidence_paths', { p_user_id: userId });
      if (error) throw new Error(error.message);
      return (data ?? []) as string[];
    },
    async listPhotos(userId, offset, limit) {
      const { data, error } = await admin.storage.from(PHOTO_BUCKET).list(userId, {
        limit,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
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
