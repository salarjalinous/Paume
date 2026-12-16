import { assert, assertEquals } from '@std/assert';

import {
  type Claimed,
  EXPO_RECEIPTS_URL,
  EXPO_SEND_URL,
  handlePushSend,
  inPlanningQuiet,
  type Outcome,
  type PushDeps,
  RECEIPT_BATCH,
  SEND_BATCH,
  toMessage,
} from './handler.ts';

const SECRET = 'test-cron-secret-0123456789abcdef0123';

function req(secret = SECRET, method = 'POST') {
  return new Request('https://x.supabase.co/functions/v1/push-send', {
    method,
    headers: { 'x-cron-secret': secret },
    body: method === 'POST' ? '{}' : undefined,
  });
}

function rows(n: number, devicesPer = 1): Claimed[] {
  const out: Claimed[] = [];
  for (let i = 1; i <= n; i++) {
    for (let d = 0; d < devicesPer; d++) {
      out.push({
        outbox_id: i,
        token: `ExponentPushToken[t${i}-${d}]`,
        title: 'Friend request',
        body: `player${i} wants to be friends on Paume.`,
        url: '/friends',
        kind: 'friend_request',
      });
    }
  }
  return out;
}

type Call = { url: string; init: RequestInit; body: any };
type ExpoFake = (url: string, body: any, call: number) => Response | Promise<Response>;

function deps(opts: {
  claimed?: Claimed[];
  due?: { ticket_id: string; token: string }[];
  expo?: ExpoFake;
  secretOk?: boolean | null;
  accessToken?: string | null;
  now?: Date;
}) {
  const calls: Call[] = [];
  const recorded: Outcome[] = [];
  const deferred: number[][] = [];
  const receiptsDone: { ids: string[]; dead: string[] }[] = [];
  const d: PushDeps = {
    checkSecret: (s) => Promise.resolve(opts.secretOk === undefined ? s === SECRET : opts.secretOk),
    claim: () => Promise.resolve(opts.claimed ?? []),
    record: (o) => {
      recorded.push(o);
      return Promise.resolve();
    },
    receiptsDue: () => Promise.resolve(opts.due ?? []),
    receiptsDone: (ids, dead) => {
      receiptsDone.push({ ids, dead });
      return Promise.resolve();
    },
    fetch: async (url, init) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, init, body });
      const expo = opts.expo ??
        ((u, b) =>
          u === EXPO_SEND_URL
            ? Response.json({
              data: b.map((_: unknown, i: number) => ({ status: 'ok', id: `tk-${calls.length}-${i}` })),
            })
            : Response.json({ data: {} }));
      return await expo(url, body, calls.length);
    },
    defer: (ids) => {
      deferred.push(ids);
      return Promise.resolve();
    },
    now: opts.now ? () => opts.now as Date : undefined,
    accessToken: opts.accessToken,
  };
  return { d, calls, recorded, receiptsDone, deferred };
}

Deno.test('refuses a missing, short or wrong secret, and non-POST', async () => {
  assertEquals((await handlePushSend(req('short'), deps({}).d)).status, 401);
  assertEquals((await handlePushSend(req(SECRET + 'x'), deps({}).d)).status, 401);
  assertEquals((await handlePushSend(req(SECRET, 'GET'), deps({}).d)).status, 405);
  assertEquals((await handlePushSend(req(), deps({ secretOk: null }).d)).status, 503);
});

Deno.test('does nothing when nothing is due', async () => {
  const f = deps({});
  const res = await handlePushSend(req(), f.d);
  assertEquals(res.status, 200);
  assertEquals(f.calls.length, 0);
  assertEquals(f.recorded.length, 0);
  assertEquals(await res.json(), { sent: 0, retry: 0, failed: 0, deferred: 0, tokens_removed: 0, receipts_checked: 0 });
});

Deno.test('messages carry the route and no location', () => {
  const m = toMessage(rows(1)[0]);
  assertEquals(m.to, 'ExponentPushToken[t1-0]');
  assertEquals(m.data, { url: '/friends', kind: 'friend_request' });
  assertEquals(m.sound, 'default');
  assertEquals(m.channelId, 'default');
  const keys = JSON.stringify(m);
  assert(!/lat|lng|longitude|latitude|coord/i.test(keys));
});

Deno.test('batches 250 messages as 100, 100 and 50', async () => {
  const f = deps({ claimed: rows(250) });
  const res = await handlePushSend(req(), f.d);
  const sends = f.calls.filter((c) => c.url === EXPO_SEND_URL);
  assertEquals(sends.map((c) => c.body.length), [SEND_BATCH, SEND_BATCH, 50]);
  assertEquals(f.recorded[0].sent.length, 250);
  assertEquals(f.recorded[0].tickets.length, 250);
  assertEquals(f.recorded[0].tickets[0], { id: 'tk-1-0', token: 'ExponentPushToken[t1-0]', outbox_id: 1 });
  assertEquals((await res.json()).sent, 250);
  const h = sends[0].init.headers as Record<string, string>;
  assertEquals(h['content-type'], 'application/json');
  assertEquals(h.authorization, undefined);
});

Deno.test('sends the access token when enhanced push security is on', async () => {
  const f = deps({ claimed: rows(1), accessToken: 'expo-token' });
  await handlePushSend(req(), f.d);
  assertEquals((f.calls[0].init.headers as Record<string, string>).authorization, 'Bearer expo-token');
});

Deno.test('DeviceNotRegistered on a ticket deletes the token; another device still counts as sent', async () => {
  const f = deps({
    claimed: rows(2, 2),
    expo: (_u, b) =>
      Response.json({
        data: b.map((m: { to: string }, i: number) =>
          m.to.endsWith('-1]')
            ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
            : { status: 'ok', id: `tk${i}` }
        ),
      }),
  });
  await handlePushSend(req(), f.d);
  const o = f.recorded[0];
  assertEquals(o.sent, [1, 2]);
  assertEquals(o.failed, []);
  assertEquals(o.dead.sort(), ['ExponentPushToken[t1-1]', 'ExponentPushToken[t2-1]']);
  assertEquals(o.tickets.length, 2);
});

Deno.test('rate limits retry, other errors fail, an Expo outage retries the whole batch', async () => {
  const f = deps({
    claimed: rows(3),
    expo: () =>
      Response.json({
        data: [
          { status: 'error', details: { error: 'MessageRateExceeded' } },
          { status: 'error', details: { error: 'MessageTooBig' } },
          { status: 'error', details: { error: 'DeviceNotRegistered' } },
        ],
      }),
  });
  await handlePushSend(req(), f.d);
  assertEquals(f.recorded[0].retry, [1]);
  assertEquals(f.recorded[0].failed, [2, 3]);
  assertEquals(f.recorded[0].dead, ['ExponentPushToken[t3-0]']);

  const down = deps({
    claimed: rows(120),
    expo: (_u, _b, n) =>
      n === 1
        ? new Response('busy', { status: 503 })
        : Response.json({ data: _b.map((_: unknown, i: number) => ({ status: 'ok', id: `x${i}` })) }),
  });
  await handlePushSend(req(), down.d);
  assertEquals(down.recorded[0].retry.length, 100);
  assertEquals(down.recorded[0].sent.length, 20);
  assertEquals(down.recorded[0].error, 'expo 503');

  const thrown = deps({ claimed: rows(2), expo: () => Promise.reject(new Error('network')) });
  await handlePushSend(req(), thrown.d);
  assertEquals(thrown.recorded[0].retry, [1, 2]);
});

Deno.test('a short ticket list retries the batch', async () => {
  const f = deps({ claimed: rows(2), expo: () => Response.json({ data: [{ status: 'ok', id: 'a' }] }) });
  await handlePushSend(req(), f.d);
  assertEquals(f.recorded[0].retry, [1, 2]);
  assertEquals(f.recorded[0].tickets, []);
});

Deno.test('receipts: batches of 1000, DeviceNotRegistered removes the token, missing receipts wait', async () => {
  const due = Array.from({ length: 1001 }, (_, i) => ({ ticket_id: `r${i}`, token: `ExponentPushToken[d${i}]` }));
  const f = deps({
    due,
    expo: (u, b) => {
      assertEquals(u, EXPO_RECEIPTS_URL);
      const data: Record<string, unknown> = {};
      for (const id of b.ids as string[]) {
        if (id === 'r5') continue; // not ready
        data[id] = id === 'r7'
          ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
          : { status: 'ok' };
      }
      return Response.json({ data });
    },
  });
  const res = await handlePushSend(req(), f.d);
  assertEquals(f.calls.map((c) => c.body.ids.length), [RECEIPT_BATCH, 1]);
  assertEquals(f.receiptsDone[0].ids.length, 1000);
  assert(!f.receiptsDone[0].ids.includes('r5'));
  assertEquals(f.receiptsDone[0].dead, ['ExponentPushToken[d7]']);
  assertEquals((await res.json()).tokens_removed, 1);
});

Deno.test('a receipts outage leaves tickets for the next run', async () => {
  const f = deps({
    due: [{ ticket_id: 'r1', token: 'ExponentPushToken[a]' }],
    expo: () => new Response('', { status: 500 }),
  });
  const res = await handlePushSend(req(), f.d);
  assertEquals(res.status, 200);
  assertEquals(f.receiptsDone[0], { ids: [], dead: [] });
});

Deno.test('only exp.host is contacted', async () => {
  const f = deps({ claimed: rows(3), due: [{ ticket_id: 'r1', token: 'ExponentPushToken[a]' }] });
  await handlePushSend(req(), f.d);
  assert(f.calls.every((c) => c.url.startsWith('https://exp.host/')));
});

// Planning kinds (20261228400000_alerts_permits.sql) -------------------------------------

// 2027-01-09 is a Saturday. 14:30 UTC is 9:30 AM New York (EST); 03:00 UTC is 10 PM the night before.
const MORNING = new Date('2027-01-09T14:30:00Z');
const NIGHT = new Date('2027-01-09T03:00:00Z');

function planning(id: number, kind: string, url: string): Claimed {
  return { outbox_id: id, token: `ExponentPushToken[p${id}]`, title: 'Keep your streak', body: 'b', url, kind };
}

Deno.test('the 9 PM to 8 AM window follows New York time, daylight saving included', () => {
  assert(inPlanningQuiet(NIGHT));
  assert(!inPlanningQuiet(MORNING));
  assert(!inPlanningQuiet(new Date('2027-01-10T01:00:00Z'))); // 8:00 PM EST
  assert(inPlanningQuiet(new Date('2027-01-10T02:00:00Z'))); // 9:00 PM EST
  assert(inPlanningQuiet(new Date('2027-07-10T11:59:00Z'))); // 7:59 AM EDT
  assert(!inPlanningQuiet(new Date('2027-07-10T12:00:00Z'))); // 8:00 AM EDT
});

Deno.test('planning messages claimed at night go back for 8 AM; others still send', async () => {
  const f = deps({
    now: NIGHT,
    claimed: [
      planning(1, 'streak_reminder', '/home'),
      planning(2, 'rate_nudge', '/rate/0b5a3000-0000-0000-0000-000000000001'),
      { ...rows(1)[0], outbox_id: 3 },
    ],
  });
  const res = await handlePushSend(req(), f.d);
  const json = await res.json();
  assertEquals(f.deferred, [[1, 2]]);
  assertEquals(f.calls.length, 1);
  assertEquals(f.calls[0].body.map((m: { data: { kind: string } }) => m.data.kind), ['friend_request']);
  assertEquals(f.recorded[0].sent, [3]);
  assertEquals(json.deferred, 2);
});

Deno.test('only planning messages at night: nothing is sent or recorded', async () => {
  const f = deps({ now: NIGHT, claimed: [planning(1, 'permit_reminder', '/permit')] });
  await handlePushSend(req(), f.d);
  assertEquals(f.calls.length, 0);
  assertEquals(f.recorded.length, 0);
  assertEquals(f.deferred, [[1]]);
});

Deno.test('planning messages send in the morning at normal priority', async () => {
  const f = deps({
    now: MORNING,
    claimed: [
      planning(1, 'court_alert', '/court/0b5a2000-0000-0000-0000-000000000002'),
      planning(2, 'permit_reminder', '/permit'),
      planning(3, 'court_alert', '/seasons'),
    ],
  });
  await handlePushSend(req(), f.d);
  assertEquals(f.deferred, []);
  assertEquals(f.calls[0].body.map((m: { priority: string }) => m.priority), ['normal', 'normal', 'normal']);
  assertEquals(f.recorded[0].sent, [1, 2, 3]);
  assertEquals(toMessage(rows(1)[0]).priority, 'high');
});

Deno.test('a route the app does not open fails without being sent', async () => {
  const f = deps({
    now: MORNING,
    claimed: [planning(1, 'court_alert', 'https://evil.example/court'), { ...rows(1)[0], outbox_id: 2 }, {
      ...rows(1)[0],
      outbox_id: 3,
      url: '/court/../../etc',
    }],
  });
  const json = await (await handlePushSend(req(), f.d)).json();
  assertEquals(f.calls[0].body.length, 1);
  assertEquals(f.recorded[0].sent, [2]);
  assertEquals(f.recorded[0].failed.sort(), [1, 3]);
  assertEquals(f.recorded[0].error, 'bad route');
  assertEquals(json.failed, 2);
});
