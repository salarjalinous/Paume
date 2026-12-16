// report-alert: emails moderators about new reports through Resend.
// The app calls this after a report is filed, and pg_cron calls it every 10 minutes through
// pg_net with the x-cron-secret header (request_report_alert), so word filter holds, which no
// app call follows, are emailed too. Deployed with --no-verify-jwt: this handler checks the
// caller itself, a signed-in account or the cron secret. Either can only flush the queue, never
// choose what is sent. Each call claims unalerted reports (most urgent first), sends one email,
// and releases the claim if the send fails so the next call retries.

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

export interface AlertDeps {
  isSignedIn(req: Request): Promise<boolean>;
  /** Whether an x-cron-secret header matches the Vault secret (cron_secret_ok). */
  cronSecretOk(secret: string): Promise<boolean>;
  claim(): Promise<AlertReport[]>;
  release(ids: string[]): Promise<void>;
  send(email: { subject: string; text: string }): Promise<void>;
}

export function alertEmail(reports: AlertReport[]): { subject: string; text: string } {
  const n = reports.length;
  const subject = n === 1
    ? `Paume report: ${reports[0].reason} (${reports[0].target_kind})`
    : `Paume: ${n} new reports`;
  const lines = reports.map((r) => {
    const who = r.target_user ? `@${r.target_user}` : 'unknown account';
    const by = r.source === 'word_filter' ? 'the word filter' : r.reporter ? `@${r.reporter}` : 'a deleted account';
    const note = r.details ? `\n  "${r.details.replace(/\s+/g, ' ').slice(0, 300)}"` : '';
    return `- ${r.reason}, ${r.target_kind} by ${who}, reported by ${by} at ${r.created_at}${note}`;
  });
  return {
    subject,
    text: [
      `${n === 1 ? 'A new report' : `${n} new reports`} need review.`,
      '',
      ...lines,
      '',
      'Open Paume, then Account, then Moderation to act. Reports involving someone under 18 come first, then stalking.',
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
  if (reports.length === 0) return Response.json({ sent: 0 });
  try {
    await deps.send(alertEmail(reports));
  } catch (e) {
    await deps.release(reports.map((r) => r.id));
    console.error('report-alert send failed', e instanceof Error ? e.message : e);
    return Response.json({ error: 'send failed' }, { status: 502 });
  }
  return Response.json({ sent: reports.length });
}
