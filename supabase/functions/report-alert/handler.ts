// report-alert: emails moderators about new reports through Resend.
// The app calls this after a report is filed; any signed-in caller can only flush the
// queue, never choose what is sent. Each call claims unalerted reports, sends one email,
// and releases the claim if the send fails so the next call retries.

export interface AlertReport {
  id: string;
  created_at: string;
  target_kind: string;
  reason: string;
  details: string | null;
  reporter: string | null;
  target_user: string | null;
}

export interface AlertDeps {
  isSignedIn(req: Request): Promise<boolean>;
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
    const by = r.reporter ? `@${r.reporter}` : 'deleted account';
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
      'Open Paume, then Account, then Moderation to act. Reports on threats or stalking come first.',
    ].join('\n'),
  };
}

export async function handleAlert(req: Request, deps: AlertDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  if (!(await deps.isSignedIn(req))) return Response.json({ error: 'unauthorized' }, { status: 401 });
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
