import { assertEquals, assertRejects } from '@std/assert';

import type { RevokeOutcome } from './apple.ts';
import { handleDelete, HELD_MESSAGE, PAGE } from './handler.ts';

// A fake court-photos folder: list() pages by offset and limit like Storage does.
function deps(
  files: string[],
  evidence: string[] = [],
  opts: { held?: boolean; queue?: string[]; apple?: boolean; revoke?: RevokeOutcome | 'throw' } = {},
) {
  const store = [...files].sort();
  const log: string[] = [];
  return {
    log,
    store,
    d: {
      userFromRequest: (r: Request) =>
        Promise.resolve(
          r.headers.get('authorization') ? { id: 'u1', apple: opts.apple ? { sub: 'apple-sub-1' } : null } : null,
        ),
      revokeApple: (code: string | null, sub: string | null): Promise<RevokeOutcome> => {
        log.push(`revoke ${code} ${sub}`);
        if (opts.revoke === 'throw') return Promise.reject(new Error('boom'));
        return Promise.resolve(opts.revoke ?? 'revoked');
      },
      appleSelfCheck: () => {
        log.push('self check');
        return Promise.resolve({ ok: true, result: 'accepted' as const });
      },
      count: (name: string) => {
        log.push(`count ${name}`);
        return Promise.resolve();
      },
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

const post = (auth = true, body?: string) =>
  new Request('http://x', { method: 'POST', headers: auth ? { authorization: 'Bearer t' } : {}, body });
const withCode = (code = 'c0de.abc-1_2') => post(true, JSON.stringify({ apple_authorization_code: code }));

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

const cron = (secret: string, body?: string) =>
  new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': secret }, body });

Deno.test('the Apple key check needs the cron secret and deletes nothing', async () => {
  const body = '{"check":"apple"}';
  const t = deps(['u1/a.jpg'], [], { queue: ['u1'] });
  assertEquals((await handleDelete(cron('wrong-secret-0123456789abcdefghijklmnop', body), t.d)).status, 401);
  assertEquals(t.log, []);
  const res = await handleDelete(cron('right-secret-0123456789abcdefghijklmnop', body), t.d);
  assertEquals(await res.json(), { ok: true, result: 'accepted' });
  assertEquals(t.log, ['self check']);
  assertEquals(t.store, ['u1/a.jpg']);
  // The scheduled call sends {} and works through the queue as before.
  const queued = await handleDelete(cron('right-secret-0123456789abcdefghijklmnop', '{}'), t.d);
  assertEquals(await queued.json(), { deleted: 1, failed: 0 });
});

Deno.test('a signed-in caller cannot run the Apple key check', async () => {
  const t = deps([]);
  assertEquals(await (await handleDelete(post(true, '{"check":"apple"}'), t.d)).json(), { deleted: true });
  assertEquals(t.log.includes('self check'), false);
});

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

// Sign in with Apple revocation ------------------------------------------------------------------

Deno.test('an Apple account: the code is revoked first, then the account is deleted', async () => {
  const t = deps(['u1/a.jpg'], [], { apple: true });
  const res = await handleDelete(withCode(), t.d);
  assertEquals(await res.json(), { deleted: true, apple_revoked: true });
  assertEquals(t.log, [
    'revoke c0de.abc-1_2 apple-sub-1',
    'count apple_revoke_revoked',
    'evidence u1',
    'rm 1',
    'user u1',
    'evidence u1',
  ]);
});

Deno.test('Apple refusing, or a revoke that throws, never stops the deletion', async () => {
  for (const revoke of ['failed', 'not_configured', 'mismatch', 'throw'] as const) {
    const t = deps([], [], { apple: true, revoke });
    const res = await handleDelete(withCode(), t.d);
    assertEquals(await res.json(), { deleted: true, apple_revoked: false });
    assertEquals(t.log.includes('user u1'), true, revoke);
    assertEquals(t.log[1], `count apple_revoke_${revoke === 'throw' ? 'failed' : revoke}`);
  }
});

Deno.test('a failing counter never stops the deletion', async () => {
  const t = deps([], [], { apple: true });
  t.d.count = () => Promise.reject(new Error('db down'));
  assertEquals(await (await handleDelete(withCode(), t.d)).json(), { deleted: true, apple_revoked: true });
  assertEquals(t.log.includes('user u1'), true);
});

Deno.test('an Apple account with no body or a bad code is deleted without a code', async () => {
  const huge = post(true, JSON.stringify({ apple_authorization_code: 'c0de', pad: 'x'.repeat(10_000) }));
  const streamed = new Request('http://x', {
    method: 'POST',
    headers: { authorization: 'Bearer t' },
    body: new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(`{"apple_authorization_code":"c0de","pad":"${'x'.repeat(5000)}"}`));
        c.close();
      },
    }),
  });
  for (
    const req of [
      post(),
      post(true, 'not json'),
      withCode('has spaces and !'),
      withCode('x'.repeat(2000)),
      huge,
      streamed,
    ]
  ) {
    const t = deps([], [], { apple: true, revoke: 'no_code' });
    assertEquals(await (await handleDelete(req, t.d)).json(), { deleted: true, apple_revoked: false });
    assertEquals(t.log.slice(0, 2), ['revoke null apple-sub-1', 'count apple_revoke_no_code']);
  }
});

Deno.test('a Google account never reaches Apple, even with a code', async () => {
  const t = deps([], []);
  assertEquals(await (await handleDelete(withCode(), t.d)).json(), { deleted: true });
  assertEquals(t.log.some((l) => l.startsWith('revoke') || l.startsWith('count')), false);
});

Deno.test('a held Apple account is revoked now (the code expires) and kept', async () => {
  const t = deps(['u1/a.jpg'], [], { apple: true, held: true });
  const res = await handleDelete(withCode(), t.d);
  assertEquals(res.status, 409);
  assertEquals(await res.json(), { error: 'held', message: HELD_MESSAGE, apple_revoked: true });
  assertEquals(t.log, ['revoke c0de.abc-1_2 apple-sub-1', 'count apple_revoke_revoked']);
  assertEquals(t.store, ['u1/a.jpg']);
});

Deno.test('queued deletions from pg_cron skip revocation', async () => {
  const t = deps([], [], { queue: ['u7'], apple: true });
  await handleDelete(cron('right-secret-0123456789abcdefghijklmnop'), t.d);
  assertEquals(t.log.some((l) => l.startsWith('revoke')), false);
});
