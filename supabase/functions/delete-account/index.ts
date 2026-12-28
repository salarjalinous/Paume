import { createClient } from '@supabase/supabase-js';

import { appleConfig, appleSelfCheck, revokeAppleTokens } from './apple.ts';
import { handleDelete } from './handler.ts';

// Private bucket for check-in photos (docs/specs/photos.md section 4.4 and section 9
// item 7): originals and friends copies, flat under the owner's id.
const PHOTO_BUCKET = 'court-photos';

// Sign in with Apple revocation (apple.ts): APPLE_TEAM_ID, APPLE_SIGNIN_KEY_ID,
// APPLE_SIGNIN_PRIVATE_KEY (the .p8) and APPLE_SIGNIN_CLIENT_ID (the bundle id). Without them,
// deletions go on and count apple_revoke_not_configured.
const apple = appleConfig((k) => Deno.env.get(k));

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) =>
  handleDelete(req, {
    async userFromRequest(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return null;
      const { data } = await admin.auth.getUser(jwt);
      if (!data.user) return null;
      const identity = data.user.identities?.find((i) => i.provider === 'apple');
      const sub = identity ? (identity.identity_data?.sub as string | undefined) ?? identity.id ?? null : null;
      return { id: data.user.id, apple: identity ? { sub } : null };
    },
    revokeApple: (code, appleSub) => revokeAppleTokens({ cfg: apple, code, appleSub, now: new Date(), fetch }),
    appleSelfCheck: () => appleSelfCheck(apple, new Date(), fetch),
    async count(name) {
      const { error } = await admin.rpc('bump_ops_count', { p_name: name });
      if (error) throw new Error(error.message);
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
