import { getSupabase } from '@/lib/supabase';

/**
 * Moderator inbox client. Every call goes through a database function that checks the
 * caller is on the moderators list; the report tables stay closed to clients.
 */

export type ReportStatus = 'open' | 'actioned' | 'dismissed';
export type ModAction = 'dismiss' | 'remove_content' | 'suspend' | 'unsuspend';

export type ModReport = {
  id: string;
  created_at: string;
  status: ReportStatus;
  /** 'ratings': a court's ratings as a whole (target_id is the court); single ratings are never shown. */
  target_kind: 'user' | 'checkin' | 'photo' | 'brief' | 'ratings' | 'tip';
  target_id: string;
  reason: string;
  details: string | null;
  reporter: string | null;
  target_user: string | null;
  target_suspended: boolean;
  preview: string | null;
  removed: boolean;
  open_reports_on_target: number;
};

const URGENT = new Set(['stalking', 'harassment', 'hate', 'sexual']);

/** Urgent reasons first (stalking leads), then oldest first, so nothing waits behind spam. */
export function sortInbox(rows: readonly ModReport[]): ModReport[] {
  const rank = (r: ModReport) => (r.reason === 'stalking' ? 0 : URGENT.has(r.reason) ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.created_at.localeCompare(b.created_at));
}

/** The actions that make sense for a report, in the order the sheet shows them. */
export function actionsFor(r: ModReport): ModAction[] {
  const out: ModAction[] = [];
  if (r.status === 'open') out.push('dismiss');
  // A court's ratings are reviewed in the rating hold queue (resolve_rating_hold), never taken down from here.
  if (r.target_kind !== 'user' && r.target_kind !== 'ratings' && !r.removed) out.push('remove_content');
  if (r.target_user) out.push(r.target_suspended ? 'unsuspend' : 'suspend');
  return out;
}

export const ACTION_LABELS: Record<ModAction, string> = {
  dismiss: 'Dismiss, no action',
  remove_content: 'Take it down',
  suspend: 'Suspend from Social',
  unsuspend: 'Lift suspension',
};

export function targetLabel(r: ModReport): string {
  const who = r.target_user ?? 'a deleted account';
  if (r.target_kind === 'checkin') return `Check-in by ${who}${r.preview ? ` at ${r.preview}` : ''}`;
  if (r.target_kind === 'ratings') return r.details?.startsWith('Ratings at ') ? r.details : "A court's ratings";
  // Tips preview their words and court; a tip the word filter held has "word filter" as the reporter.
  if (r.target_kind === 'tip') return `Tip by ${who}${r.preview ? `: ${r.preview}` : ''}`;
  if (r.target_kind === 'photo') return `Photo by ${who}${r.preview ? ` at ${r.preview}` : ''}`;
  if (r.target_kind === 'brief') return 'A court brief';
  return `Account ${who}`;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Moderation needs an account.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(/moderators only/.test(error.message) ? 'Moderators only.' : error.message);
  return data as T;
}

export async function isModerator(): Promise<boolean> {
  try {
    return Boolean(await rpc<boolean>('is_moderator'));
  } catch {
    return false;
  }
}
export async function loadReports(status: ReportStatus): Promise<ModReport[]> {
  return (await rpc<ModReport[]>('mod_reports', { p_status: status })) ?? [];
}
export const actOnReport = (id: string, action: ModAction, note?: string) =>
  rpc<void>('mod_act', { p_report: id, p_action: action, p_note: note ?? null });
