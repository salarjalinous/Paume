import { assertEquals, assertRejects } from '@std/assert';

import { handleDelete, HELD_MESSAGE, PAGE } from './handler.ts';

// A fake court-photos folder: list() pages by offset and limit like Storage does.
function deps(files: string[], evidence: string[] = [], opts: { held?: boolean; queue?: string[] } = {}) {
  const store = [...files].sort();
  const log: string[] = [];
  return {
    log,
    store,
    d: {
      userFromRequest: (r: Request) => Promise.resolve(r.headers.get('authorization') ? { id: 'u1' } : null),
      begin: (_id: string) => Promise.resolve(opts.held ? ('held' as const) : ('ok' as const)),
      cronSecretOk: (s: string) => Promise.resolve(s === 'right-secret-0123456789abcdefghijklmnop'),
      due: (_limit: number) => Promise.resolve([...(opts.queue ?? [])]),
      evidencePaths: (id: string) => {
        log.push(`evidence ${id}`);
        return Promise.resolve([...evidence]);
      },
      listPhotos: (_id: string, offset: number, limit: number) => Promise.resolve(store.slice(offset, offset + limit)),
      removePhotos: (p: string[]) => {
        if (p.length > PAGE) throw new Error('remove called with more than a page');
        p.forEach((x) => store.splice(store.indexOf(x), 1));
        log.push(`rm ${p.length}`);
        return Promise.resolve();
      },
      deleteUser: (id: string) => {
        log.push(`user ${id}`);
        return Promise.resolve();
      },
    },
  };
}

const post = (auth = true) =>
  new Request('http://x', { method: 'POST', headers: auth ? { authorization: 'Bearer t' } : {} });

const many = (n: number, prefix = 'u1/p') =>
  Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(5, '0')}.jpg`);

Deno.test('deletes every photo, then the user, then sweeps again', async () => {
  const t = deps(['u1/a.jpg', 'u1/b.jpg', 'u1/c.jpg']);
  const res = await handleDelete(post(), t.d);
  assertEquals(res.status, 200);
  assertEquals(t.store, []);
  assertEquals(t.log, ['evidence u1', 'rm 3', 'user u1', 'evidence u1']);
});

Deno.test('pages past 1000 files', async () => {
  const t = deps(many(2 * PAGE + 500));
  assertEquals((await handleDelete(post(), t.d)).status, 200);
  assertEquals(t.store, []);
  assertEquals(t.log, ['evidence u1', `rm ${PAGE}`, `rm ${PAGE}`, 'rm 500', 'user u1', 'evidence u1']);
});

Deno.test('keeps evidence files and deletes everything else, across pages', async () => {
  const files = many(PAGE + 10);
  // One evidence pair on the first page, one on the second.
  const evidence = [files[3], files[4], files[PAGE + 5], files[PAGE + 6]];
  const t = deps(files, evidence);
  assertEquals((await handleDelete(post(), t.d)).status, 200);
  assertEquals(t.store, evidence);
  assertEquals(t.log, ['evidence u1', `rm ${PAGE}`, 'rm 6', 'user u1', 'evidence u1']);
});

Deno.test('a file that was all evidence ends the sweep without looping', async () => {
  const t = deps(['u1/x-full.jpg', 'u1/x-thumb.jpg'], ['u1/x-full.jpg', 'u1/x-thumb.jpg']);
  assertEquals((await handleDelete(post(), t.d)).status, 200);
  assertEquals(t.store, ['u1/x-full.jpg', 'u1/x-thumb.jpg']);
  assertEquals(t.log, ['evidence u1', 'user u1', 'evidence u1']);
});

Deno.test('removes nothing when the evidence lookup fails', async () => {
  const t = deps(['u1/a.jpg']);
  t.d.evidencePaths = () => Promise.reject(new Error('db down'));
  await assertRejects(() => handleDelete(post(), t.d));
  assertEquals(t.store, ['u1/a.jpg']);
  assertEquals(t.log, []);
});

Deno.test('refuses anonymous callers', async () => {
  assertEquals((await handleDelete(post(false), deps([]).d)).status, 401);
});

Deno.test('never deletes outside the user folder', async () => {
  const t = deps(['u2/x.jpg']);
  await assertRejects(() => handleDelete(post(), t.d));
  assertEquals(t.log, ['evidence u1']);
});

Deno.test('a held account is not deleted and the caller hears why', async () => {
  const t = deps(['u1/a.jpg'], [], { held: true });
  const res = await handleDelete(post(), t.d);
  assertEquals(res.status, 409);
  assertEquals(await res.json(), { error: 'held', message: HELD_MESSAGE });
  assertEquals(t.store, ['u1/a.jpg']);
  assertEquals(t.log, []);
});

const cron = (secret: string) => new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': secret } });

Deno.test('pg_cron deletes the queued accounts with the secret, never without it', async () => {
  const t = deps([], [], { queue: ['u7', 'u8'] });
  assertEquals((await handleDelete(cron('wrong-secret-0123456789abcdefghijklmnop'), t.d)).status, 401);
  assertEquals((await handleDelete(cron('short'), t.d)).status, 401);
  assertEquals(t.log, []);
  const res = await handleDelete(cron('right-secret-0123456789abcdefghijklmnop'), t.d);
  assertEquals(await res.json(), { deleted: 2, failed: 0 });
  assertEquals(t.log, ['evidence u7', 'user u7', 'evidence u7', 'evidence u8', 'user u8', 'evidence u8']);
});

Deno.test('one failed account does not stop the queue', async () => {
  const t = deps([], [], { queue: ['u7', 'u8'] });
  const ok = t.d.deleteUser;
  t.d.deleteUser = (id: string) => (id === 'u7' ? Promise.reject(new Error('auth down')) : ok(id));
  assertEquals(await (await handleDelete(cron('right-secret-0123456789abcdefghijklmnop'), t.d)).json(), {
    deleted: 1,
    failed: 1,
  });
});
