import { assert, assertEquals } from '@std/assert';

import {
  type Bucket,
  BUDGET_MS,
  type CopyJob,
  EVIDENCE,
  GALLERY,
  handleSweep,
  PHOTOS,
  type SweepDeps,
  type VaultJob,
} from './handler.ts';

const SECRET = 'test-cron-secret-0123456789abcdef0123';
const post = (secret = SECRET, method = 'POST', body?: string) =>
  new Request('https://x.supabase.co/functions/v1/photo-sweeper', {
    method,
    headers: { 'x-cron-secret': secret },
    body,
  });

const friend = (n: number): CopyJob => ({
  id: `p${n}`,
  sourceFull: `u/p${n}-full.jpg`,
  sourceThumb: `u/p${n}-thumb.jpg`,
  destFull: `u/p${n}-friends-full.jpg`,
  destThumb: `u/p${n}-friends-thumb.jpg`,
});
const gallery = (n: number): CopyJob => ({
  id: `g${n}`,
  sourceFull: `u/p${n}-full.jpg`,
  sourceThumb: `u/p${n}-thumb.jpg`,
  destFull: `court/g${n}-full.jpg`,
  destThumb: `court/g${n}-thumb.jpg`,
});

type Mark = (id: string, call: number) => boolean | Error;

/** Storage and the database as one in-memory fake; `log` keeps the order of what happened. */
function fake(opts: {
  queue?: [Bucket, string][];
  vaults?: VaultJob[];
  releases?: CopyJob[];
  galleries?: CopyJob[];
  /** Files that exist besides the originals of every job. */
  files?: string[];
  mark?: Mark;
  fail?: (op: string, key: string) => boolean;
  now?: () => number;
}) {
  const jobs = [...(opts.releases ?? []), ...(opts.galleries ?? [])];
  const files = new Map<string, Uint8Array>();
  for (const j of jobs) {
    files.set(`${PHOTOS}:${j.sourceFull}`, new TextEncoder().encode(`full ${j.sourceFull}`));
    files.set(`${PHOTOS}:${j.sourceThumb}`, new TextEncoder().encode(`thumb ${j.sourceThumb}`));
  }
  for (const f of opts.files ?? []) files.set(f, new TextEncoder().encode('old'));
  let queue = [...(opts.queue ?? [])];
  const log: string[] = [];
  const calls = new Map<string, number>();
  const step = (op: string, key: string) => {
    log.push(`${op} ${key}`);
    if (opts.fail?.(op, key)) throw new Error(`${op} is down`);
  };
  const mark = (id: string) => {
    const call = (calls.get(id) ?? 0) + 1;
    calls.set(id, call);
    step('mark', id);
    const r = opts.mark?.(id, call) ?? true;
    if (r instanceof Error) throw r;
    return r;
  };
  // Async so a throw becomes a rejection, as with the real client.
  const d: SweepDeps = {
    cronSecretOk: (s) => Promise.resolve(s === SECRET),
    due: async (bucket, limit) => {
      await Promise.resolve();
      step('due', bucket);
      return queue.filter(([b]) => b === bucket).slice(0, limit).map(([, n]) => n);
    },
    done: async (bucket, names) => {
      await Promise.resolve();
      step('done', `${bucket}:${names.join(',')}`);
      queue = queue.filter(([b, n]) => b !== bucket || !names.includes(n));
    },
    remove: async (bucket, names) => {
      await Promise.resolve();
      step('remove', `${bucket}:${names.join(',')}`);
      for (const n of names) files.delete(`${bucket}:${n}`);
    },
    download: async (bucket, name) => {
      await Promise.resolve();
      step('download', `${bucket}:${name}`);
      const f = files.get(`${bucket}:${name}`);
      if (!f) throw new Error('Object not found');
      return f;
    },
    upload: async (bucket, name, bytes) => {
      await Promise.resolve();
      step('upload', `${bucket}:${name}`);
      if (files.has(`${bucket}:${name}`)) throw new Error('Duplicate');
      files.set(`${bucket}:${name}`, bytes);
    },
    vaultDue: () => Promise.resolve(opts.vaults ?? []),
    keep: async (name, bytes) => {
      await Promise.resolve();
      step('keep', name);
      files.set(`${EVIDENCE}:${name}`, bytes);
    },
    // As mark_photo_vaulted: the old files are queued only when it says yes.
    markVaulted: async (id) => {
      await Promise.resolve();
      const yes = mark(id);
      if (yes) { for (const n of opts.vaults!.find((v) => v.id === id)!.names) queue.push([PHOTOS, n]); }
      return yes;
    },
    releasesDue: () => Promise.resolve(opts.releases ?? []),
    markReleased: async (id) => await Promise.resolve().then(() => mark(id)),
    galleryDue: () => Promise.resolve(opts.galleries ?? []),
    markCopied: async (id) => await Promise.resolve().then(() => mark(id)),
    selfCheck: async () => {
      await Promise.resolve();
      step('selfCheck', '');
      return { ok: true, screen: null, bytes: 1, draw_ms: 1, check_ms: 1 };
    },
    now: opts.now,
  };
  return { d, files, log, queue: () => queue, text: (k: string) => new TextDecoder().decode(files.get(k)) };
}

Deno.test('the photo self check needs the secret and does nothing else', async () => {
  const f = fake({ queue: [[PHOTOS, 'u/a-full.jpg']] });
  const body = '{"check":"photos"}';
  assertEquals((await handleSweep(post(SECRET + 'x', 'POST', body), f.d)).status, 401);
  assertEquals(f.log, []);
  assertEquals((await (await handleSweep(post(SECRET, 'POST', body), f.d)).json()).ok, true);
  assertEquals(f.log, ['selfCheck ']);
  // The scheduled call sends {} and sweeps as before.
  await handleSweep(post(SECRET, 'POST', '{}'), f.d);
  assertEquals(f.queue(), []);
});

const run = async (f: ReturnType<typeof fake>) => await (await handleSweep(post(), f.d)).json();

Deno.test('refuses a missing, short or wrong secret, and non-POST, before touching anything', async () => {
  const f = fake({ queue: [[PHOTOS, 'u/a-full.jpg']] });
  assertEquals((await handleSweep(post('short'), f.d)).status, 401);
  assertEquals((await handleSweep(post(SECRET + 'x'), f.d)).status, 401);
  assertEquals((await handleSweep(post(SECRET, 'GET'), f.d)).status, 405);
  assertEquals(f.log, []);
});

Deno.test('deletes queued files in both buckets, then takes them off the queue', async () => {
  const f = fake({
    queue: [[PHOTOS, 'u/a-full.jpg'], [PHOTOS, 'u/a-thumb.jpg'], [GALLERY, 'court/g-full.jpg']],
    files: [
      `${PHOTOS}:u/a-full.jpg`,
      `${PHOTOS}:u/a-thumb.jpg`,
      `${PHOTOS}:u/b-full.jpg`,
      `${GALLERY}:court/g-full.jpg`,
    ],
  });
  assertEquals(await run(f), { vaulted: 0, deleted: 3, released: 0, gallery: 0, failed: 0 });
  assertEquals([...f.files.keys()], [`${PHOTOS}:u/b-full.jpg`]);
  assertEquals(f.queue(), []);
  assert(
    f.log.indexOf(`remove ${PHOTOS}:u/a-full.jpg,u/a-thumb.jpg`) <
      f.log.indexOf(`done ${PHOTOS}:u/a-full.jpg,u/a-thumb.jpg`),
  );
});

Deno.test('a failed delete keeps the queue and does not stop the other bucket or the copies', async () => {
  const f = fake({
    queue: [[PHOTOS, 'u/a-full.jpg'], [GALLERY, 'court/g-full.jpg']],
    releases: [friend(1)],
    fail: (op, key) => op === 'remove' && key === `${PHOTOS}:u/a-full.jpg`,
  });
  assertEquals(await run(f), { vaulted: 0, deleted: 1, released: 1, gallery: 0, failed: 1 });
  assertEquals(f.queue(), [[PHOTOS, 'u/a-full.jpg']]);
});

Deno.test('friends copies: fresh uploads of both files, an old copy removed first, marked last', async () => {
  const j = friend(1);
  const f = fake({ releases: [j], files: [`${PHOTOS}:${j.destFull}`] });
  assertEquals(await run(f), { vaulted: 0, deleted: 0, released: 1, gallery: 0, failed: 0 });
  assertEquals(f.text(`${PHOTOS}:${j.destFull}`), `full ${j.sourceFull}`);
  assertEquals(f.text(`${PHOTOS}:${j.destThumb}`), `thumb ${j.sourceThumb}`);
  assert(f.files.has(`${PHOTOS}:${j.sourceFull}`) && f.files.has(`${PHOTOS}:${j.sourceThumb}`), 'originals stay');
  assertEquals(f.log.slice(-4), [
    `remove ${PHOTOS}:${j.destFull},${j.destThumb}`,
    `upload ${PHOTOS}:${j.destFull}`,
    `upload ${PHOTOS}:${j.destThumb}`,
    'mark p1',
  ]);
});

Deno.test('gallery copies go from court-photos to court-gallery', async () => {
  const j = gallery(1);
  const f = fake({ galleries: [j] });
  assertEquals(await run(f), { vaulted: 0, deleted: 0, released: 0, gallery: 1, failed: 0 });
  assertEquals(f.text(`${GALLERY}:${j.destFull}`), `full ${j.sourceFull}`);
  assertEquals(f.text(`${GALLERY}:${j.destThumb}`), `thumb ${j.sourceThumb}`);
});

for (const code of ['copy_outside_window', 'copy_before_release', 'copy_outside_batch']) {
  Deno.test(`${code} removes both copies and tries only once`, async () => {
    const j = gallery(1);
    const f = fake({ galleries: [j], mark: () => new Error(`mark_gallery_copied: ${code}`) });
    assertEquals(await run(f), { vaulted: 0, deleted: 0, released: 0, gallery: 0, failed: 1 });
    assert(!f.files.has(`${GALLERY}:${j.destFull}`) && !f.files.has(`${GALLERY}:${j.destThumb}`));
    assertEquals(f.log.filter((l) => l.startsWith('mark')).length, 1);
  });
}

Deno.test('a photo that changed meanwhile (false) loses both copies and is not a failure', async () => {
  const j = friend(1);
  const f = fake({ releases: [j], mark: () => false });
  assertEquals(await run(f), { vaulted: 0, deleted: 0, released: 0, gallery: 0, failed: 0 });
  assert(!f.files.has(`${PHOTOS}:${j.destFull}`) && !f.files.has(`${PHOTOS}:${j.destThumb}`));
});

Deno.test('copy_missing uploads again once', async () => {
  const j = friend(1);
  const f = fake({
    releases: [j],
    mark: (_, call) => call === 1 ? new Error('mark_photo_released: copy_missing') : true,
  });
  assertEquals((await run(f)).released, 1);
  assertEquals(f.log.filter((l) => l === `upload ${PHOTOS}:${j.destFull}`).length, 2);
});

Deno.test('a lost answer never deletes copies that may already be released', async () => {
  const j = friend(1);
  const lost = fake({ releases: [j], mark: () => new Error('TypeError: fetch failed') });
  assertEquals((await run(lost)).failed, 1);
  assert(lost.files.has(`${PHOTOS}:${j.destFull}`) && lost.files.has(`${PHOTOS}:${j.destThumb}`));
  const back = fake({ releases: [j], mark: (_, call) => call === 1 ? new Error('fetch failed') : true });
  assertEquals((await run(back)).released, 1);
});

Deno.test('a failed upload leaves no half copy, and the other photos still go', async () => {
  const f = fake({
    releases: [friend(1), friend(2)],
    fail: (op, key) => op === 'upload' && key.includes('p1-friends-thumb'),
  });
  assertEquals(await run(f), { vaulted: 0, deleted: 0, released: 1, gallery: 0, failed: 1 });
  assert(!f.files.has(`${PHOTOS}:u/p1-friends-full.jpg`));
  assert(f.files.has(`${PHOTOS}:u/p2-friends-full.jpg`));
});

Deno.test('a missing original is a failure and writes nothing', async () => {
  const j = friend(1);
  const f = fake({ releases: [j], fail: (op, key) => op === 'download' && key.endsWith('p1-thumb.jpg') });
  assertEquals((await run(f)).failed, 1);
  assert(!f.log.some((l) => l.startsWith('upload') || l.startsWith('mark')));
});

Deno.test('no copy starts once the time budget is spent', async () => {
  let t = 0;
  const f = fake({
    releases: Array.from({ length: 20 }, (_, i) => friend(i + 1)),
    now: () => t,
    mark: () => {
      t = BUDGET_MS;
      return true;
    },
  });
  const { released } = await run(f);
  assert(released >= 1 && released <= 4, `released ${released}`);
});

const removed: VaultJob = { id: 'v1', names: ['u/v1-full.jpg', 'u/v1-thumb.jpg'] };
const originals = removed.names.map((n) => `${PHOTOS}:${n}`);
const evidence = removed.names.map((n) => `${EVIDENCE}:${n}`);

Deno.test('a removed photo moves to court-evidence and leaves court-photos in the same run', async () => {
  const f = fake({ vaults: [removed], files: originals });
  assertEquals(await run(f), { vaulted: 1, deleted: 2, released: 0, gallery: 0, failed: 0 });
  assertEquals([...f.files.keys()], evidence);
});

Deno.test('an original is never deleted before its copy is kept and checked', async () => {
  for (
    const opts of [
      { fail: (op: string, key: string) => op === 'keep' && key.endsWith('thumb.jpg') },
      { mark: () => new Error('mark_photo_vaulted: evidence_missing') },
    ]
  ) {
    const f = fake({ vaults: [removed, { id: 'v2', names: [] }], files: originals, ...opts });
    assert((await run(f)).failed >= 1);
    for (const o of originals) assert(f.files.has(o), `${o} is gone`);
  }
});

Deno.test('a photo released meanwhile leaves nothing in court-evidence', async () => {
  const f = fake({ vaults: [removed], files: originals, mark: () => false });
  assertEquals((await run(f)).vaulted, 0);
  assertEquals([...f.files.keys()], originals);
});

Deno.test('evidence whose time is over is deleted', async () => {
  const f = fake({ queue: [[EVIDENCE, 'u/v1-full.jpg']], files: evidence });
  assertEquals((await run(f)).deleted, 1);
  assertEquals([...f.files.keys()], [evidence[1]]);
});
