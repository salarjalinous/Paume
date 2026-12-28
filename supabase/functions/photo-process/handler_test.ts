import { assert, assertEquals, assertRejects } from '@std/assert';

import { cleanJpeg } from '../_shared/jpeg.ts';
import { picture, SECRETS, tagged, twoFaced } from '../_shared/testdata/photos.ts';
import { handleProcess, type Outcome, type ProcessDeps } from './handler.ts';
import type { Screen } from './vision.ts';

const ID = '3f1c2a34-0000-4000-8000-000000000001';
const FULL = `ana/${ID}-full.jpg`;
const THUMB = `ana/${ID}-thumb.jpg`;
const CLEAN: Screen = {
  adult: 'VERY_UNLIKELY',
  spoof: 'UNLIKELY',
  medical: 'UNLIKELY',
  violence: 'UNLIKELY',
  racy: 'UNLIKELY',
  face_count: 0,
};
const post = (body: unknown = { photo_id: ID }, method = 'POST') =>
  new Request('https://x.supabase.co/functions/v1/photo-process', {
    method,
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });

/** The database and Storage as one fake. Deciding is the database's job (photo_process_test.sql). */
function fake(opts: {
  file?: Uint8Array;
  /** A thumbnail the client uploaded itself. */
  thumb?: Uint8Array;
  signedIn?: boolean;
  begin?: Error | Partial<{ go: boolean; may_screen: boolean; state: string }>;
  screen?: Screen | null;
  fail?: (op: string) => boolean;
} = {}) {
  const files = new Map([[FULL, opts.file ?? tagged(800, 600)]]);
  if (opts.thumb) files.set(THUMB, opts.thumb);
  const log: string[] = [];
  const screened: Uint8Array[] = [];
  const finished: { file: unknown; screen: Screen | null }[] = [];
  const step = (op: string) => {
    log.push(op);
    if (opts.fail?.(op)) throw new Error(`${op} is down`);
  };
  const done: Outcome = { state: 'ready', gallery_state: 'none', note: 'ok' };
  // deno-lint-ignore require-await
  const a = <A extends unknown[], T>(f: (...x: A) => T) => async (...x: A) => f(...x);
  const deps: ProcessDeps = {
    userFromRequest: a(() => (opts.signedIn === false ? null : { id: 'ana' })),
    begin: a((id: string, user: string) => {
      step(`begin ${user}`);
      assertEquals(id, ID);
      if (opts.begin instanceof Error) throw opts.begin;
      const base = { go: true, may_screen: true, full_path: FULL, thumb_path: THUMB, state: 'screening' };
      return { ...base, gallery_state: 'none', note: 'ok', ...opts.begin };
    }),
    undo: a(() => step('undo')),
    reject: a(() => step('reject')),
    finish: a((_id: string, _user: string, file: unknown, screen: Screen | null) => {
      step('finish');
      finished.push({ file, screen });
      return done;
    }),
    download: a((name: string) => {
      step('download');
      return files.get(name)!;
    }),
    overwrite: a((name: string, bytes: Uint8Array) => {
      step(`overwrite ${name === FULL ? 'full' : name === THUMB ? 'thumb' : name}`);
      files.set(name, bytes);
    }),
    screen: a((bytes: Uint8Array) => {
      step('screen');
      screened.push(bytes);
      return opts.screen === undefined ? CLEAN : opts.screen;
    }),
  };
  return { deps, files, log, screened, finished };
}

const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

Deno.test('strips, makes the thumbnail, then screens what will be shown', async () => {
  const f = fake();
  const res = await handleProcess(post(), f.deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { state: 'ready', gallery_state: 'none', note: 'ok' });
  assertEquals(f.log, ['begin ana', 'download', 'overwrite full', 'overwrite thumb', 'screen', 'finish']);
  const full = f.files.get(FULL)!;
  for (const s of SECRETS) {
    assert(!latin1(full).includes(s) && !latin1(f.files.get(THUMB)!).includes(s), `${s} is still in a file`);
  }
  // Vision judged exactly the file friends will see, with nothing that tells where it was taken.
  assertEquals(f.screened, [full]);
  assertEquals(f.finished, [{ file: { width: 800, height: 600, bytes: full.length }, screen: CLEAN }]);
});

Deno.test('a thumbnail the client sent is replaced by one made from the photo', async () => {
  const sneaky = picture(300, 300);
  const f = fake({ thumb: sneaky });
  await handleProcess(post(), f.deps);
  const t = cleanJpeg(f.files.get(THUMB)!);
  assertEquals([t.width, t.height], [400, 300]);
});

Deno.test('no screening result, or the daily cap, still finishes, with nothing to call it clean', async () => {
  const down = fake({ screen: null });
  assertEquals((await handleProcess(post(), down.deps)).status, 200);
  assertEquals(down.finished[0].screen, null);
  const capped = fake({ begin: { may_screen: false } });
  await handleProcess(post(), capped.deps);
  assertEquals(capped.finished[0].screen, null);
  assertEquals(capped.screened, []);
});

Deno.test('asking again returns the answer and sends nothing out', async () => {
  const f = fake({ begin: { go: false, state: 'held' } });
  assertEquals((await (await handleProcess(post(), f.deps)).json()).state, 'held');
  assertEquals(f.log, ['begin ana']);
});

Deno.test('a file that is not a usable JPEG is rejected before screening', async () => {
  for (
    const file of [new Uint8Array([1, 2, 3]), picture(1700, 120), tagged(400, 300).subarray(0, 900), twoFaced(400, 300)]
  ) {
    const f = fake({ file });
    const res = await handleProcess(post(), f.deps);
    assertEquals([res.status, await res.json()], [422, { error: 'bad_photo' }]);
    assertEquals(f.log, ['begin ana', 'download', 'reject']);
  }
});

Deno.test('a storage failure can be tried again and never reaches screening', async () => {
  for (const op of ['download', 'overwrite full', 'overwrite thumb']) {
    const f = fake({ fail: (o) => o === op });
    const res = await handleProcess(post(), f.deps);
    assertEquals([res.status, await res.json()], [503, { error: 'try_again' }]);
    assertEquals(f.log.at(-1), 'undo');
    assert(!f.log.includes('screen'));
  }
});

Deno.test('a paid-for result is saved on the second try, and never undone', async () => {
  let n = 0;
  const f = fake({ fail: (o) => o === 'finish' && ++n === 1 });
  assertEquals((await handleProcess(post(), f.deps)).status, 200);
  assertEquals(f.screened.length, 1);
  const down = fake({ fail: (o) => o === 'finish' });
  await assertRejects(() => handleProcess(post(), down.deps));
  assert(!down.log.includes('undo'));
});

Deno.test('refuses other callers, other methods and bad ids', async () => {
  assertEquals((await handleProcess(post({}, 'GET'), fake().deps)).status, 405);
  assertEquals((await handleProcess(post(), fake({ signedIn: false }).deps)).status, 401);
  for (const body of ['nonsense', {}, { photo_id: 7 }, { photo_id: "x' or 1=1" }]) {
    const f = fake();
    assertEquals((await handleProcess(post(body), f.deps)).status, 400);
    assertEquals(f.log, []);
  }
  for (const [code, status] of [['no_photo', 404], ['file_missing', 409], ['photos_off', 403]] as const) {
    const res = await handleProcess(post(), fake({ begin: new Error(`photo_process_begin: ${code}`) }).deps);
    assertEquals([res.status, await res.json()], [status, { error: code }]);
  }
});
