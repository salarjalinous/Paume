import { assertEquals, assertStringIncludes } from '@std/assert';

import { alertEmail, type AlertPhoto, type AlertReport, handleAlert } from './handler.ts';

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

function deps(queue: AlertReport[], failSend = false, signedIn = true, waiting: AlertPhoto[] = []) {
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
      claimPhotos: () => Promise.resolve(waiting.splice(0)),
      releasePhotos: (ids: string[]) => {
        log.push(`release photos ${ids.join(',')}`);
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

Deno.test('photos waiting for a person go out with the reports, or on their own', async () => {
  const held: AlertPhoto = { id: '1', kind: 'photo_held' };
  const gallery: AlertPhoto = { id: '2', kind: 'photo_gallery' };
  const alone = deps([], false, true, [held, gallery]);
  assertEquals(await (await handleAlert(post(), alone.d)).json(), { sent: 2 });
  assertEquals(alone.log, ['send Paume: 2 photos to review']);
  const failed = deps([report('1')], true, true, [held]);
  assertEquals((await handleAlert(post(), failed.d)).status, 502);
  assertEquals(failed.log, ['send Paume report: spam (checkin)', 'release 1', 'release photos 1']);
  const { text } = alertEmail([], [held, held, gallery, { id: 'e', kind: 'photo_evidence' }]);
  assertStringIncludes(text, '2 photos held by the automatic check. Only the owner can see them.');
  assertStringIncludes(text, '1 photo waiting for a court gallery.');
  assertStringIncludes(text, '1 photo kept from a deleted account');
});

Deno.test('a problem with photos never holds back the reports', async () => {
  const t = deps([report('1', { reason: 'child_safety' })]);
  t.d.claimPhotos = () => Promise.reject(new Error('claim_photo_alerts: not found'));
  assertEquals(await (await handleAlert(post(), t.d)).json(), { sent: 1 });
  assertEquals(t.log, ['send Paume report: child_safety (checkin)']);
});
