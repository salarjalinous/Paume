import { assertEquals, assertRejects } from '@std/assert';

import { handleDelete } from './handler.ts';

function deps(files: string[]) {
  const store = [...files];
  const log: string[] = [];
  return {
    log,
    store,
    d: {
      userFromRequest: (r: Request) => Promise.resolve(r.headers.get('authorization') ? { id: 'u1' } : null),
      listPhotos: () => Promise.resolve(store.slice(0, 2)),
      removePhotos: (p: string[]) => {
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

Deno.test('deletes every photo in pages, then the user', async () => {
  const t = deps(['u1/a.jpg', 'u1/b.jpg', 'u1/c.jpg']);
  const res = await handleDelete(post(), t.d);
  assertEquals(res.status, 200);
  assertEquals(t.store, []);
  assertEquals(t.log, ['rm 2', 'rm 1', 'user u1']);
});

Deno.test('refuses anonymous callers', async () => {
  assertEquals((await handleDelete(post(false), deps([]).d)).status, 401);
});

Deno.test('never deletes outside the user folder', async () => {
  const t = deps(['u2/x.jpg']);
  await assertRejects(() => handleDelete(post(), t.d));
  assertEquals(t.log, []);
});
