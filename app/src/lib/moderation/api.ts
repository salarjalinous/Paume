import { getSupabase } from '@/lib/supabase';

/**
 * Moderator inbox client. Every call goes through a database function that checks the
 * caller is on the moderators list; the report tables stay closed to clients.
 */

export type ReportStatus = 'open' | 'actioned' | 'dismissed';
export type ModAction = 'dismiss' | 'remove_content' | 'suspend' | 'unsuspend' | 'mark_under_18' | 'hold_account';

export type ModReport = {
  id: string;
  created_at: string;
  status: ReportStatus;
  /** 'ratings': a court's ratings as a whole (target_id is the court); single ratings are never shown. */
  target_kind: 'user' | 'checkin' | 'photo' | 'brief' | 'ratings' | 'tip' | 'hit';
  target_id: string;
  reason: string;
  details: string | null;
  /** The reporter's username; null for the word filter (see source) or a deleted account. */
  reporter: string | null;
  /** 'word_filter' when the filter held a tip; 'user' for every report a person filed. */
  source?: 'user' | 'word_filter';
  target_user: string | null;
  target_suspended: boolean;
  /** When the target account's legal hold ends, or null when it has none. */
  target_held_until?: string | null;
  /** Whether the target account is under 18 (self-declared or marked by a moderator). */
  target_minor?: boolean;
  preview: string | null;
  removed: boolean;
  open_reports_on_target: number;
};

const URGENT = new Set(['harassment', 'hate', 'sexual', 'privacy']);

/** How soon a report needs a moderator: child safety, then stalking, then other harm, then the rest. Matches report_urgency in SQL. */
export function urgency(reason: string): number {
  if (reason === 'child_safety') return 0;
  if (reason === 'stalking') return 1;
  return URGENT.has(reason) ? 2 : 3;
}

/** Most urgent first (child safety leads, then stalking), then oldest first, so nothing waits behind spam. */
export function sortInbox(rows: readonly ModReport[]): ModReport[] {
  return [...rows].sort((a, b) => urgency(a.reason) - urgency(b.reason) || a.created_at.localeCompare(b.created_at));
}

/** The actions that make sense for a report, in the order the sheet shows them. */
export function actionsFor(r: ModReport): ModAction[] {
  const out: ModAction[] = [];
  if (r.status === 'open') out.push('dismiss');
  // A court's ratings are reviewed in the rating hold queue (resolve_rating_hold), never taken down from here.
  if (r.target_kind !== 'user' && r.target_kind !== 'ratings' && !r.removed) out.push('remove_content');
  if (r.target_user) {
    out.push(r.target_suspended ? 'unsuspend' : 'suspend');
    if (!r.target_minor) out.push('mark_under_18');
    out.push('hold_account');
  }
  return out;
}

export const ACTION_LABELS: Record<ModAction, string> = {
  dismiss: 'Dismiss, no action',
  remove_content: 'Take it down',
  suspend: 'Suspend from Social',
  unsuspend: 'Lift suspension',
  mark_under_18: 'Mark under 18',
  hold_account: 'Hold account',
};

/** The action's label for this report: a running hold can only be extended. */
export function actionLabel(r: ModReport, a: ModAction): string {
  return a === 'hold_account' && r.target_held_until ? 'Extend the hold' : ACTION_LABELS[a];
}

/** Who filed it, as the inbox says it. */
export function reporterLabel(r: Pick<ModReport, 'reporter' | 'source'>): string {
  if (r.source === 'word_filter') return 'the word filter';
  return r.reporter ?? 'a deleted account';
}

/** What a confirmed action does, said before it happens. */
export function confirmBody(r: ModReport, action: ModAction): string {
  switch (action) {
    case 'suspend':
      return `${r.target_user} loses Social, and their follows end. Check-ins still work.`;
    case 'remove_content':
      return r.target_kind === 'hit'
        ? 'The hit is cancelled and its link says so. Players are told the host cancelled it.'
        : 'It disappears from friends’ activity, the court page or a shared link. The owner keeps their own copy.';
    case 'mark_under_18':
      return `${r.target_user} is treated as 13 to 17: their follows end, they leave upcoming hits, hits they host are cancelled, and their tips stop showing. Check-ins still work.`;
    case 'hold_account':
      return `Everything tied to ${r.target_user} is kept for a year, and the account cannot be deleted until the hold ends. They are not told. ${ACTION_LABELS.hold_account} again to extend it.`;
    default:
      return `${r.target_user} gets Social and sharing back. Their old follows do not return.`;
  }
}

export function targetLabel(r: ModReport): string {
  const who = r.target_user ?? 'a deleted account';
  if (r.target_kind === 'checkin') return `Check-in by ${who}${r.preview ? ` at ${r.preview}` : ''}`;
  if (r.target_kind === 'ratings') return r.details?.startsWith('Ratings at ') ? r.details : "A court's ratings";
  // Tips preview their words and court.
  if (r.target_kind === 'tip') return `Tip by ${who}${r.preview ? `: ${r.preview}` : ''}`;
  if (r.target_kind === 'photo') return `Photo by ${who}${r.preview ? ` at ${r.preview}` : ''}`;
  // The server's own record of the hit (court, time, host, the real note), never the reporter's words.
  if (r.target_kind === 'hit') return `Hit, reporting ${who}${r.preview ? `. ${r.preview}` : ''}`;
  if (r.target_kind === 'brief') return r.preview ? `A court brief. ${r.preview}` : 'A court brief';
  return `Account ${who}`;
}

export async function modRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Moderation needs an account.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(/moderators only/.test(error.message) ? 'Moderators only.' : error.message);
  return data as T;
}

export async function isModerator(): Promise<boolean> {
  try {
    return Boolean(await modRpc<boolean>('is_moderator'));
  } catch {
    return false;
  }
}
export async function loadReports(status: ReportStatus): Promise<ModReport[]> {
  return (await modRpc<ModReport[]>('mod_reports', { p_status: status })) ?? [];
}
export const actOnReport = (id: string, action: ModAction, note?: string) =>
  modRpc<void>('mod_act', { p_report: id, p_action: action, p_note: note ?? null });
