// Deletes queued photo files and writes release-time copies (see handler.ts).
// Deployed with --no-verify-jwt: pg_cron calls it through pg_net with the x-cron-secret
// header, which is checked against the Vault secret push_cron_secret, never an API key.
import { createClient } from '@supabase/supabase-js';

import { selfCheck } from '../photo-process/self-check.ts';
import { screenWithVision } from '../photo-process/vision.ts';
import { type CopyJob, EVIDENCE, handleSweep } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

/** Calls a database function; the raised code (copy_missing and so on) is the error message. */
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

type ReleaseRow = {
  photo_id: string;
  source_full: string;
  source_thumb: string;
  copy_full: string;
  copy_thumb: string;
};
type VaultRow = { photo_id: string; full_path: string | null; thumb_path: string | null };
type GalleryRow = {
  gallery_id: string;
  source_full: string;
  source_thumb: string;
  dest_full: string;
  dest_thumb: string;
};

Deno.serve((req) =>
  handleSweep(req, {
    cronSecretOk: async (secret) => (await rpc<boolean | null>('cron_secret_ok', { p_secret: secret })) === true,
    due: async (bucket, limit) =>
      (await rpc<string[] | null>('photo_sweep_due', { p_bucket: bucket, p_limit: limit })) ?? [],
    async done(bucket, names) {
      await rpc('photo_sweep_done', { p_bucket: bucket, p_names: names });
    },
    async remove(bucket, names) {
      const { error } = await admin.storage.from(bucket).remove(names);
      if (error) throw new Error(`remove: ${error.message}`);
    },
    async download(bucket, name) {
      const { data, error } = await admin.storage.from(bucket).download(name);
      if (error) throw new Error(`download: ${error.message}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async upload(bucket, name, bytes) {
      const { error } = await admin.storage.from(bucket).upload(name, bytes, {
        contentType: 'image/jpeg',
        upsert: false,
      });
      if (error) throw new Error(`upload: ${error.message}`);
    },
    vaultDue: async (limit) =>
      ((await rpc<VaultRow[] | null>('photo_vault_due', { p_limit: limit })) ?? []).map((r) => ({
        id: r.photo_id,
        names: [r.full_path, r.thumb_path].filter((n) => n !== null),
      })),
    async keep(name, bytes) {
      const { error } = await admin.storage.from(EVIDENCE).upload(name, bytes, {
        contentType: 'image/jpeg',
        upsert: true,
      });
      if (error) throw new Error(`keep: ${error.message}`);
    },
    markVaulted: async (id) => (await rpc<boolean>('mark_photo_vaulted', { p_photo_id: id })) === true,
    releasesDue: async (limit) =>
      ((await rpc<ReleaseRow[] | null>('photo_releases_due', { p_limit: limit })) ?? []).map((r): CopyJob => ({
        id: r.photo_id,
        sourceFull: r.source_full,
        sourceThumb: r.source_thumb,
        destFull: r.copy_full,
        destThumb: r.copy_thumb,
      })),
    markReleased: async (id) => (await rpc<boolean>('mark_photo_released', { p_photo_id: id })) === true,
    galleryDue: async (limit) =>
      ((await rpc<GalleryRow[] | null>('gallery_copies_due', { p_limit: limit })) ?? []).map((r): CopyJob => ({
        id: r.gallery_id,
        sourceFull: r.source_full,
        sourceThumb: r.source_thumb,
        destFull: r.dest_full,
        destThumb: r.dest_thumb,
      })),
    markCopied: async (id) => (await rpc<boolean>('mark_gallery_copied', { p_gallery_id: id })) === true,
    selfCheck: () =>
      selfCheck((bytes) =>
        screenWithVision(
          bytes,
          Deno.env.get('GOOGLE_VISION_API_KEY') || undefined,
          (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }),
        )
      ),
  })
);
