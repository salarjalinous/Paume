// report-alert: emails moderators about new reports through Resend.
// The app calls this after a report is filed, and pg_cron calls it every 10 minutes through
// pg_net with the x-cron-secret header (request_report_alert), so word filter holds, which no
// app call follows, are emailed too. Deployed with --no-verify-jwt: this handler checks the
// caller itself, a signed-in account or the cron secret. Either can only flush the queue, never
// choose what is sent. Each call claims unalerted reports (most urgent first), sends one email,
// and releases the claim if the send fails so the next call retries. Photos waiting for a person
// (held by screening, or for the court gallery) go in the same email as a count.

export interface AlertReport {
  id: string;
  created_at: string;
  target_kind: string;
  reason: string;
  details: string | null;
  reporter: string | null;
  target_user: string | null;
  /** 'word_filter' for a tip the filter held; 'user' otherwise (reporter null: a deleted account). */
  source?: 'user' | 'word_filter';
}

/** A photo waiting for a person (claim_photo_alerts). photo_evidence: its account was deleted. */
export interface AlertPhoto {
  id: string;
  kind: 'photo_held' | 'photo_gallery' | 'photo_evidence';
}

export interface AlertDeps {
  isSignedIn(req: Request): Promise<boolean>;
  /** Whether an x-cron-secret header matches the Vault secret (cron_secret_ok). */
  cronSecretOk(secret: string): Promise<boolean>;
  claim(): Promise<AlertReport[]>;
  release(ids: string[]): Promise<void>;
  claimPhotos(): Promise<AlertPhoto[]>;
  releasePhotos(ids: string[]): Promise<void>;
  send(email: { subject: string; text: string }): Promise<void>;
}

const photos = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

export function alertEmail(reports: AlertReport[], waiting: AlertPhoto[] = []): { subject: string; text: string } {
  const n = reports.length;
  const count = (kind: AlertPhoto['kind']) => waiting.filter((w) => w.kind === kind).length;
  const held = count('photo_held');
  const gallery = count('photo_gallery');
  const evidence = count('photo_evidence');
  const subject = n === 0
    ? `Paume: ${photos(waiting.length)} to review`
    : n === 1
    ? `Paume report: ${reports[0].reason} (${reports[0].target_kind})`
    : `Paume: ${n} new reports`;
  const lines = reports.map((r) => {
    const who = r.target_user ? `@${r.target_user}` : 'unknown account';
    const by = r.source === 'word_filter' ? 'the word filter' : r.reporter ? `@${r.reporter}` : 'a deleted account';
    const note = r.details ? `\n  "${r.details.replace(/\s+/g, ' ').slice(0, 300)}"` : '';
    return `- ${r.reason}, ${r.target_kind} by ${who}, reported by ${by} at ${r.created_at}${note}`;
  });
  const photoLines = [
    ...(held
      ? [`- ${photos(held)} held by the automatic check. Only the owner can see ${held === 1 ? 'it' : 'them'}.`]
      : []),
    ...(evidence ? [`- ${photos(evidence)} kept from a deleted account, held or reported before it went.`] : []),
    ...(gallery ? [`- ${photos(gallery)} waiting for a court gallery.`] : []),
  ];
  return {
    subject,
    text: [
      ...(n ? [`${n === 1 ? 'A new report needs' : `${n} new reports need`} review.`, '', ...lines, ''] : []),
      ...(photoLines.length ? ['Photos to review, in the Photos tab:', '', ...photoLines, ''] : []),
      'Open Paume, then Account, then Moderation to act.' +
      (n ? ' Reports involving someone under 18 come first, then stalking.' : ''),
    ].join('\n'),
  };
}

export async function handleAlert(req: Request, deps: AlertDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const secret = req.headers.get('x-cron-secret');
  // The Vault secret is 32+ characters; a shorter one is refused before any database call.
  if (secret && secret.length < 32) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const allowed = secret ? await deps.cronSecretOk(secret) : await deps.isSignedIn(req);
  if (!allowed) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const reports = await deps.claim();
  // A problem with photos never holds back the reports.
  const waiting = await deps.claimPhotos().catch((e) => {
    console.error('report-alert: photos failed', e instanceof Error ? e.message : e);
    return [];
  });
  if (reports.length + waiting.length === 0) return Response.json({ sent: 0 });
  try {
    await deps.send(alertEmail(reports, waiting));
  } catch (e) {
    if (reports.length) await deps.release(reports.map((r) => r.id));
    if (waiting.length) await deps.releasePhotos(waiting.map((w) => w.id));
    console.error('report-alert send failed', e instanceof Error ? e.message : e);
    return Response.json({ error: 'send failed' }, { status: 502 });
  }
  return Response.json({ sent: reports.length + waiting.length });
}
