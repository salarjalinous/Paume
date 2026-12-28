// photo-sweeper: the cleanup job for court photos (docs/specs/photos.md, "photo-sweeper
// contract"). pg_cron calls it through pg_net every 10 minutes with the x-cron-secret header
// (request_photo_sweep in 20270101000000_photo_sweeper.sql), only when something is due. Each run:
//   1. moves the originals of photos a moderator removed, and of evidence, to court-evidence,
//      so links made earlier stop working;
//   2. deletes the files queued in storage_sweep. photo_sweep_due leaves out evidence that has
//      not moved and the files of accounts on a legal hold, so this function never sees them;
//   3. writes the friends copies that are due (00:00 to 03:00 New York only);
//   4. writes the gallery copies that are due (the 8th of the month, New York, only).
// Copies are fresh uploads of the downloaded bytes, never Storage copy() or move(), which may
// carry the original's timestamps and so the hour someone played (Court Rule 1). The database
// checks each copy's timestamps before anyone can read it (mark_photo_released,
// mark_gallery_copied). A copy it refuses is deleted and written again in the next window.
// Every step is safe to repeat: whatever fails stays due.

import type { SelfCheck } from '../photo-process/self-check.ts';

export const PHOTOS = 'court-photos';
export const GALLERY = 'court-gallery';
export const EVIDENCE = 'court-evidence';
export type Bucket = typeof PHOTOS | typeof GALLERY | typeof EVIDENCE;

/** Files deleted per bucket in one run. */
export const DELETE_LIMIT = 500;
/** Copies asked for in one run; the time budget usually ends it first. */
export const COPY_LIMIT = 200;
/** Photos copied at the same time (each is at most two 2 MB files in memory). */
export const COPY_PARALLEL = 4;
/** Photos moved to court-evidence in one run. */
export const VAULT_LIMIT = 100;
/** No new copy starts after this long, well inside the platform's limit and the next run. */
export const BUDGET_MS = 45_000;
const MIN_SECRET_LENGTH = 32;

/** What the mark functions raise when a copy breaks the timing rule. The copy must go. */
const REFUSED = /copy_(outside_window|outside_batch|before_release)/;
const MISSING = /copy_missing/;

/** One photo to copy: originals in court-photos, copies at destFull and destThumb. */
export type CopyJob = { id: string; sourceFull: string; sourceThumb: string; destFull: string; destThumb: string };

/** A photo whose originals must leave court-photos: the files of it that exist there. */
export type VaultJob = { id: string; names: string[] };

export interface SweepDeps {
  /** Whether an x-cron-secret header matches the Vault secret (cron_secret_ok). */
  cronSecretOk(secret: string): Promise<boolean>;
  /** Queued files of a bucket that may be deleted now (photo_sweep_due). */
  due(bucket: Bucket, limit: number): Promise<string[]>;
  /** Takes deleted files off the queue (photo_sweep_done). */
  done(bucket: Bucket, names: string[]): Promise<void>;
  /** Storage remove(); a name that does not exist is not an error. */
  remove(bucket: Bucket, names: string[]): Promise<void>;
  download(bucket: Bucket, name: string): Promise<Uint8Array>;
  /** A new object, never an overwrite, as image/jpeg. */
  upload(bucket: Bucket, name: string, bytes: Uint8Array): Promise<void>;
  vaultDue(limit: number): Promise<VaultJob[]>;
  /** Writes a file to court-evidence, over one a run that stopped halfway left there. */
  keep(name: string, bytes: Uint8Array): Promise<void>;
  /**
   * mark_photo_vaulted: checks the files arrived and queues the old ones for deletion. False when
   * the photo is no longer due; throws evidence_missing.
   */
  markVaulted(id: string): Promise<boolean>;
  releasesDue(limit: number): Promise<CopyJob[]>;
  /** mark_photo_released: true when released, false when no longer due; throws the raised code. */
  markReleased(id: string): Promise<boolean>;
  galleryDue(limit: number): Promise<CopyJob[]>;
  markCopied(id: string): Promise<boolean>;
  /** Sends a drawn picture through the photo check (body {"check":"photos"}); touches no photo. */
  selfCheck(): Promise<SelfCheck>;
  /** Milliseconds, for tests. */
  now?: () => number;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function deleteQueued(deps: SweepDeps, bucket: Bucket): Promise<number> {
  const names = await deps.due(bucket, DELETE_LIMIT);
  if (names.length === 0) return 0;
  // Files first, then the queue: if this stops halfway the names are simply tried again.
  await deps.remove(bucket, names);
  await deps.done(bucket, names);
  return names.length;
}

/** Moves one photo's originals. The old files go only once the database has seen the new ones. */
async function vaultOne(deps: SweepDeps, job: VaultJob): Promise<boolean> {
  for (const name of job.names) await deps.keep(name, await deps.download(PHOTOS, name));
  if (await deps.markVaulted(job.id)) return true;
  await deps.remove(EVIDENCE, job.names);
  return false;
}

/** Copies one photo. True when released, false when it is no longer due; throws otherwise. */
async function copyOne(
  deps: SweepDeps,
  bucket: Bucket,
  job: CopyJob,
  mark: (id: string) => Promise<boolean>,
): Promise<boolean> {
  const copies = [job.destFull, job.destThumb];
  const [full, thumb] = await Promise.all([
    deps.download(PHOTOS, job.sourceFull),
    deps.download(PHOTOS, job.sourceThumb),
  ]);
  const write = async () => {
    // A copy left by an earlier try has old timestamps, so it is never reused.
    await deps.remove(bucket, copies);
    await deps.upload(bucket, job.destFull, full);
    await deps.upload(bucket, job.destThumb, thumb);
  };
  try {
    await write();
  } catch (e) {
    await deps.remove(bucket, copies).catch(() => undefined);
    throw e;
  }
  for (let attempt = 1;; attempt++) {
    try {
      if (await mark(job.id)) return true;
      // The photo changed meanwhile (deleted, reported, unshared): nothing may stay behind.
      await deps.remove(bucket, copies);
      return false;
    } catch (e) {
      if (REFUSED.test(message(e))) {
        await deps.remove(bucket, copies);
        throw e;
      }
      // Anything else, such as a lost answer, may mean the photo was released: deleting the
      // copies could leave a released photo without files. Ask once more, then leave them.
      // Nobody can read an unreleased copy, and the next run replaces it.
      if (attempt === 2) throw e;
      if (MISSING.test(message(e))) await write();
    }
  }
}

async function copyDue(
  deps: SweepDeps,
  bucket: Bucket,
  jobs: readonly CopyJob[],
  mark: (id: string) => Promise<boolean>,
  outOfTime: () => boolean,
): Promise<{ copied: number; failed: number }> {
  let next = 0;
  let copied = 0;
  let failed = 0;
  const worker = async () => {
    while (next < jobs.length && !outOfTime()) {
      const job = jobs[next++];
      try {
        if (await copyOne(deps, bucket, job, mark)) copied++;
      } catch (e) {
        // One bad photo never stops the others. No id or path in the log: paths name the owner.
        failed++;
        console.error(`photo-sweeper: a ${bucket} copy failed`, message(e));
      }
    }
  };
  await Promise.all(Array.from({ length: COPY_PARALLEL }, worker));
  return { copied, failed };
}

export async function handleSweep(req: Request, deps: SweepDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const secret = req.headers.get('x-cron-secret') ?? '';
  if (secret.length < MIN_SECRET_LENGTH || !(await deps.cronSecretOk(secret))) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null) as { check?: unknown } | null;
  if (body?.check === 'photos') return Response.json(await deps.selfCheck());

  const now = deps.now ?? Date.now;
  const started = now();
  const outOfTime = () => now() - started >= BUDGET_MS;
  const result = { vaulted: 0, deleted: 0, released: 0, gallery: 0, failed: 0 };
  // Each duty runs even when another one fails.
  const attempt = async (duty: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      result.failed++;
      console.error(`photo-sweeper: ${duty} failed`, message(e));
    }
  };

  // Taking down comes first: a photo a moderator removed should be gone within minutes.
  await attempt('evidence', async () => {
    for (const job of await deps.vaultDue(VAULT_LIMIT)) {
      if (outOfTime()) return;
      try {
        if (await vaultOne(deps, job)) result.vaulted++;
      } catch (e) {
        result.failed++;
        console.error('photo-sweeper: moving evidence failed', message(e));
      }
    }
  });
  for (const bucket of [PHOTOS, GALLERY, EVIDENCE] as const) {
    await attempt(`deleting from ${bucket}`, async () => {
      result.deleted += await deleteQueued(deps, bucket);
    });
  }
  await attempt('friends copies', async () => {
    const r = await copyDue(deps, PHOTOS, await deps.releasesDue(COPY_LIMIT), deps.markReleased, outOfTime);
    result.released = r.copied;
    result.failed += r.failed;
  });
  await attempt('gallery copies', async () => {
    const r = await copyDue(deps, GALLERY, await deps.galleryDue(COPY_LIMIT), deps.markCopied, outOfTime);
    result.gallery = r.copied;
    result.failed += r.failed;
  });
  return Response.json(result);
}
