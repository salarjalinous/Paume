import { assertEquals, assertStringIncludes } from '@std/assert';

import { alertEmail, type AlertReport, handleAlert } from './handler.ts';

const report = (id: string, extra: Partial<AlertReport> = {}): AlertReport => ({
  id,
  created_at: '2026-12-14T12:00:00Z',
  target_kind: 'checkin',
  reason: 'spam',
  details: null,
  reporter: 'amy',
  target_user: 'bob',
  ...extra,
});

function deps(queue: AlertReport[], failSend = false, signedIn = true) {
  const log: string[] = [];
  return {
    log,
    d: {
      isSignedIn: () => Promise.resolve(signedIn),
      cronSecretOk: (s: string) => Promise.resolve(s === 'right-secret-0123456789abcdefghijklmnop'),
      claim: () => Promise.resolve(queue.splice(0)),
      release: (ids: string[]) => {
        log.push(`release ${ids.join(',')}`);
        return Promise.resolve();
      },
      send: (e: { subject: string }) => {
        log.push(`send ${e.subject}`);
        return failSend ? Promise.reject(new Error('down')) : Promise.resolve();
      },
    },
  };
}

const post = () => new Request('http://x', { method: 'POST' });

Deno.test('sends one email for all claimed reports', async () => {
  const t = deps([report('1'), report('2')]);
  const res = await handleAlert(post(), t.d);
  assertEquals(await res.json(), { sent: 2 });
  assertEquals(t.log, ['send Paume: 2 new reports']);
});

Deno.test('sends nothing when the queue is empty', async () => {
  const t = deps([]);
  assertEquals(await (await handleAlert(post(), t.d)).json(), { sent: 0 });
  assertEquals(t.log, []);
});

Deno.test('releases the claim when Resend fails', async () => {
  const t = deps([report('1')], true);
  assertEquals((await handleAlert(post(), t.d)).status, 502);
  assertEquals(t.log, ['send Paume report: spam (checkin)', 'release 1']);
});

Deno.test('refuses signed-out callers and other methods', async () => {
  assertEquals((await handleAlert(post(), deps([report('1')], false, false).d)).status, 401);
  assertEquals((await handleAlert(new Request('http://x'), deps([]).d)).status, 405);
});

Deno.test('email text names reason, people and a trimmed note', () => {
  const e = alertEmail([report('1', { reason: 'stalking', details: 'line one\nline two', reporter: null })]);
  assertEquals(e.subject, 'Paume report: stalking (checkin)');
  assertStringIncludes(e.text, 'stalking, checkin by @bob, reported by a deleted account');
  assertStringIncludes(e.text, '"line one line two"');
});

const cron = (secret: string) => new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': secret } });

Deno.test('pg_cron flushes the queue with the secret, never without it', async () => {
  const t = deps([report('1')], false, false);
  assertEquals((await handleAlert(cron('wrong-secret-0123456789abcdefghijklmnop'), t.d)).status, 401);
  assertEquals((await handleAlert(cron('short'), t.d)).status, 401);
  assertEquals(t.log, []);
  assertEquals(await (await handleAlert(cron('right-secret-0123456789abcdefghijklmnop'), t.d)).json(), { sent: 1 });
});

Deno.test('names the word filter and a deleted reporter apart', () => {
  const { text } = alertEmail([
    report('1', { target_kind: 'tip', reporter: null, source: 'word_filter' }),
    report('2', { reporter: null, source: 'user', reason: 'child_safety' }),
  ]);
  assertStringIncludes(text, 'reported by the word filter');
  assertStringIncludes(text, 'reported by a deleted account');
  assertStringIncludes(text, 'under 18 come first');
});
