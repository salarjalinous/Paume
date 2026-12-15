import { assertEquals, assertRejects } from '@std/assert';

import { handleDelete, PAGE } from './handler.ts';

// A fake court-photos folder: list() pages by offset and limit like Storage does.
function deps(files: string[], evidence: string[] = []) {
  const store = [...files].sort();
  const log: string[] = [];
  return {
    log,
    store,
    d: {
      userFromRequest: (r: Request) => Promise.resolve(r.headers.get('authorization') ? { id: 'u1' } : null),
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
