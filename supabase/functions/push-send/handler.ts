// push-send: delivers queued notifications through the Expo Push API (docs/specs/notifications.md).
//
// pg_cron calls it every minute through pg_net with the x-cron-secret header (request_push_send
// in 20261226100000_push_notifications.sql), only when something is due. Each run:
//   1. claims due messages (push_claim): one row per message and device, locked so two runs
//      never send the same message;
//   2. posts them to https://exp.host/--/api/v2/push/send in batches of 100 (Expo's limit),
//      with Authorization: Bearer EXPO_ACCESS_TOKEN when that secret is set (Expo's enhanced
//      push security);
//   3. records the result (push_record): a message is sent when Expo accepted it for any
//      device, retried next minute when Expo was down or rate limited (up to 3 attempts),
//      otherwise failed. Tokens Expo calls DeviceNotRegistered are deleted at once;
//   4. reads receipts for tickets at least 15 minutes old (push_receipts_due) from
//      https://exp.host/--/api/v2/push/getReceipts in batches of 1000, and deletes tokens
//      whose receipt says DeviceNotRegistered (push_receipts_done).
// A message carries a title, a body and data.url (an app route the app opens, ALLOWED_URL:
// /rate/<check-in id>, /h/<hit code>, /court/<court id>, or a screen name). Never a
// coordinate, and the rate nudge's lock-screen text never names the court; its URL holds
// only the player's own check-in id, which nothing but their signed-in app can open.
// Only exp.host is ever contacted.
//
// Two guards run before sending (20261228400000_alerts_permits.sql): a row whose route is not
// one the app opens fails without being sent, and a planning message (court_alert,
// rate_nudge, streak_reminder, permit_reminder) claimed between 9 PM and 8 AM New York goes
// back to the queue for 8 AM (push_defer) without spending an attempt. Planning messages go
// out at normal priority; the others stay high.

export const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
/** Expo accepts at most 100 messages per send request. */
export const SEND_BATCH = 100;
/** Expo accepts at most 1000 ids per receipts request. */
export const RECEIPT_BATCH = 1000;
export const CLAIM_LIMIT = 500;
export const FETCH_TIMEOUT_MS = 15_000;
export const ANDROID_CHANNEL = 'default';
const MIN_SECRET_LENGTH = 32;

/** Routes the app opens (notificationHref in app/src/lib/notifications/routes.ts). */
export const ALLOWED_URL =
  /^\/(friends|home|seasons|permit|h\/[A-Za-z0-9]{12}|court\/[0-9a-f-]{36}|rate\/[0-9a-f-]{36})$/;

/** Kinds that are never delivered between 9 PM and 8 AM New York and are not urgent. */
export const PLANNING_KINDS: ReadonlySet<string> = new Set([
  'court_alert',
  'rate_nudge',
  'streak_reminder',
  'permit_reminder',
]);
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 8;

/** Whether `now` is between 9 PM and 8 AM in New York, whatever the server's zone. */
export function inPlanningQuiet(now: Date): boolean {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now),
  );
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/**
 * Splits claimed rows into rows to send, message ids to put back for 8 AM, and message ids
 * to fail because their route is not one the app opens.
 */
export function screenClaimed(
  claimed: readonly Claimed[],
  now: Date,
): { send: Claimed[]; defer: number[]; badRoute: number[] } {
  const quiet = inPlanningQuiet(now);
  const send: Claimed[] = [];
  const defer = new Set<number>();
  const badRoute = new Set<number>();
  for (const c of claimed) {
    if (typeof c.url !== 'string' || !ALLOWED_URL.test(c.url)) badRoute.add(c.outbox_id);
    else if (quiet && PLANNING_KINDS.has(c.kind)) defer.add(c.outbox_id);
    else send.push(c);
  }
  return { send, defer: [...defer], badRoute: [...badRoute] };
}

/** Errors worth another try next minute; anything else fails the message for that device. */
const RETRYABLE = new Set(['MessageRateExceeded']);

export type Claimed = {
  outbox_id: number;
  token: string;
  title: string | null;
  body: string | null;
  url: string;
  kind: string;
};

export type Ticket = { id: string; token: string; outbox_id: number };

export type Outcome = {
  sent: number[];
  retry: number[];
  failed: number[];
  tickets: Ticket[];
  dead: string[];
  error: string | null;
};

export interface PushDeps {
  /** Checks the x-cron-secret header (push_secret_ok). Null when the secret is not set up. */
  checkSecret(secret: string): Promise<boolean | null>;
  claim(limit: number): Promise<Claimed[]>;
  record(outcome: Outcome): Promise<void>;
  receiptsDue(limit: number): Promise<{ ticket_id: string; token: string }[]>;
  receiptsDone(ticketIds: string[], deadTokens: string[]): Promise<void>;
  /** Puts claimed messages back in the queue for 8 AM New York (push_defer). */
  defer(outboxIds: number[]): Promise<void>;
  /** The clock, for tests. */
  now?: () => Date;
  fetch(input: string, init: RequestInit): Promise<Response>;
  /** EXPO_ACCESS_TOKEN, when enhanced push security is on. */
  accessToken?: string | null;
}

export type ExpoMessage = {
  to: string;
  title?: string;
  body?: string;
  data: { url: string; kind: string };
  sound: 'default';
  channelId: string;
  priority: 'high' | 'normal';
};

/** One Expo message per claimed row. */
export function toMessage(c: Claimed): ExpoMessage {
  return {
    to: c.token,
    ...(c.title ? { title: c.title } : {}),
    ...(c.body ? { body: c.body } : {}),
    data: { url: c.url, kind: c.kind },
    sound: 'default',
    channelId: ANDROID_CHANNEL,
    priority: PLANNING_KINDS.has(c.kind) ? 'normal' : 'high',
  };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function headers(accessToken?: string | null): Record<string, string> {
  return {
    accept: 'application/json',
    'accept-encoding': 'gzip, deflate',
    'content-type': 'application/json',
    ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
  };
}

async function postJson(deps: PushDeps, url: string, body: unknown): Promise<any> {
  const res = await deps.fetch(url, {
    method: 'POST',
    headers: headers(deps.accessToken),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`expo ${res.status}`);
  }
  return await res.json();
}

type TicketResult = { status?: string; id?: string; message?: string; details?: { error?: string } };

/**
 * Sends claimed rows and works out each message's outcome. A message with several devices
 * is sent when any device accepted it; retried when none accepted and any failure was
 * temporary; failed otherwise.
 */
export async function sendClaimed(deps: PushDeps, claimed: readonly Claimed[]): Promise<Outcome> {
  const ok = new Set<number>();
  const temp = new Set<number>();
  const all = new Set<number>();
  const tickets: Ticket[] = [];
  const dead = new Set<string>();
  let error: string | null = null;

  for (const batch of chunk(claimed, SEND_BATCH)) {
    for (const c of batch) all.add(c.outbox_id);
    let results: TicketResult[];
    try {
      const json = await postJson(deps, EXPO_SEND_URL, batch.map(toMessage));
      results = Array.isArray(json?.data) ? json.data : [];
      if (results.length !== batch.length) throw new Error('expo answered with the wrong number of tickets');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      for (const c of batch) temp.add(c.outbox_id);
      continue;
    }
    batch.forEach((c, i) => {
      const t = results[i] ?? {};
      if (t.status === 'ok' && typeof t.id === 'string') {
        ok.add(c.outbox_id);
        tickets.push({ id: t.id, token: c.token, outbox_id: c.outbox_id });
        return;
      }
      const code = t.details?.error ?? 'unknown';
      if (code === 'DeviceNotRegistered') dead.add(c.token);
      else if (RETRYABLE.has(code)) temp.add(c.outbox_id);
      error = code;
    });
  }

  const sent = [...all].filter((id) => ok.has(id));
  const retry = [...all].filter((id) => !ok.has(id) && temp.has(id));
  const failed = [...all].filter((id) => !ok.has(id) && !temp.has(id));
  return { sent, retry, failed, tickets, dead: [...dead], error: error ? String(error).slice(0, 200) : null };
}

/** Reads receipts for due tickets. Returns the ids checked and the tokens to delete. */
export async function checkReceipts(
  deps: PushDeps,
  due: readonly { ticket_id: string; token: string }[],
): Promise<{ done: string[]; dead: string[] }> {
  const done: string[] = [];
  const dead = new Set<string>();
  for (const batch of chunk(due, RECEIPT_BATCH)) {
    let data: Record<string, TicketResult>;
    try {
      const json = await postJson(deps, EXPO_RECEIPTS_URL, { ids: batch.map((t) => t.ticket_id) });
      data = json?.data && typeof json.data === 'object' ? json.data : {};
    } catch {
      // Try again next run; tickets older than a day are dropped by the database.
      continue;
    }
    for (const t of batch) {
      const r = data[t.ticket_id];
      if (!r) continue; // Not ready yet.
      done.push(t.ticket_id);
      if (r.status === 'error' && r.details?.error === 'DeviceNotRegistered') dead.add(t.token);
    }
  }
  return { done, dead: [...dead] };
}

export async function handlePushSend(req: Request, deps: PushDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const given = req.headers.get('x-cron-secret') ?? '';
  if (given.length < MIN_SECRET_LENGTH) return Response.json({ error: 'unauthorized' }, { status: 401 });
  let allowed: boolean | null;
  try {
    allowed = await deps.checkSecret(given);
  } catch {
    return Response.json({ error: 'not_configured' }, { status: 503 });
  }
  if (allowed === null) return Response.json({ error: 'not_configured' }, { status: 503 });
  if (!allowed) return Response.json({ error: 'unauthorized' }, { status: 401 });

  const claimed = await deps.claim(CLAIM_LIMIT);
  let outcome: Outcome = { sent: [], retry: [], failed: [], tickets: [], dead: [], error: null };
  let deferred = 0;
  if (claimed.length > 0) {
    const screened = screenClaimed(claimed, deps.now ? deps.now() : new Date());
    if (screened.defer.length > 0) {
      await deps.defer(screened.defer);
      deferred = screened.defer.length;
    }
    if (screened.send.length > 0) outcome = await sendClaimed(deps, screened.send);
    if (screened.badRoute.length > 0) {
      outcome = { ...outcome, failed: [...outcome.failed, ...screened.badRoute], error: outcome.error ?? 'bad route' };
    }
    if (screened.send.length > 0 || screened.badRoute.length > 0) await deps.record(outcome);
  }

  const due = await deps.receiptsDue(RECEIPT_BATCH);
  let receipts = { done: [] as string[], dead: [] as string[] };
  if (due.length > 0) {
    receipts = await checkReceipts(deps, due);
    await deps.receiptsDone(receipts.done, receipts.dead);
  }

  return Response.json({
    sent: outcome.sent.length,
    retry: outcome.retry.length,
    failed: outcome.failed.length,
    deferred,
    tokens_removed: new Set([...outcome.dead, ...receipts.dead]).size,
    receipts_checked: receipts.done.length,
  });
}
