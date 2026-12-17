import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { noteAgeBand } from '@/lib/age/band';
import { useSession } from '@/lib/auth/session';
import type { CourtSurface } from '@/lib/courts/types';
import { reportHit } from '@/lib/hits/api';
import { acceptCurrentTerms, currentTermsVersion } from '@/lib/legal/terms';
import type { ActivityItem } from '@/lib/social/activity';
import { getSupabase } from '@/lib/supabase';
import { REPORT_PROMISE } from '@/lib/social/rules';

/**
 * Social v1 client (spec section 7). Every call goes through a database function
 * that acts only as the signed-in user; the tables are closed to clients.
 */

/**
 * The terms version this build was written against. The server's current_terms_version is the
 * source of truth (lib/legal/terms.ts); this is only the fallback when it cannot be read.
 */
export const TERMS_VERSION = '2026-12-14';

export type AgeBand = 'under_13' | '13_17' | '18_plus';
export type SocialGate = 'suspended' | 'needs_username' | 'needs_age' | 'under_18' | 'needs_terms' | 'ready';

type GateProfile = {
  username: string | null;
  age_band: AgeBand | null;
  terms_accepted_at: string | null;
  terms_version?: string | null;
  suspended_at?: string | null;
};

/** Whether the profile agreed to the current terms version (recorded at sign-in since 2026-12-16). */
export function termsCurrent(p: GateProfile, currentVersion: string = TERMS_VERSION): boolean {
  if (!p.terms_accepted_at) return false;
  // Rows read without the version column fall back to the date alone.
  return p.terms_version === undefined || p.terms_version === currentVersion;
}

export function socialGate(p: GateProfile, currentVersion: string = TERMS_VERSION): SocialGate {
  if (p.suspended_at) return 'suspended';
  if (!p.username) return 'needs_username';
  if (!p.age_band) return 'needs_age';
  if (p.age_band !== '18_plus') return 'under_18';
  if (!termsCurrent(p, currentVersion)) return 'needs_terms';
  return 'ready';
}

/**
 * Reasons for reporting a person, a check-in or a hit. Child safety comes first: moderators see
 * those reports first too (sortInbox, mod_reports).
 */
export const REPORT_REASONS = [
  { value: 'child_safety', label: 'Involves someone under 18' },
  { value: 'harassment', label: 'Threats, harassment or bullying' },
  { value: 'stalking', label: 'Following me or sharing where I am' },
  { value: 'privacy', label: 'Names or exposes a person' },
  { value: 'hate', label: 'Hate or abuse' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'impersonation', label: 'Pretending to be someone' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

export type ActivityRow = {
  checkin_id: string;
  username: string;
  played_on: string;
  court_id: string;
  court_name: string;
  borough: string | null;
  surfaces: CourtSurface[] | null;
};

/** Day only: the start of the court's calendar day, so no time of day exists to show. */
export function rowToActivity(r: ActivityRow): ActivityItem {
  const [y, m, d] = r.played_on.split('-').map(Number);
  return {
    id: r.checkin_id,
    kind: 'checkin',
    username: r.username,
    happenedAt: new Date(y, m - 1, d),
    courtId: r.court_id,
    courtName: r.court_name,
    borough: r.borough,
    surfaces: r.surfaces ?? [],
    viewerFollows: true,
    blocked: false,
  };
}

export type Connection = {
  username: string;
  kind: 'request' | 'follower' | 'following' | 'requested' | 'blocked';
  since: string;
  /** Where a follow came from: 'invite_link' when they opened your invite link (docs/specs/social-safety.md). */
  via?: string | null;
};

export function groupConnections(rows: readonly Connection[]) {
  const by = (k: Connection['kind']) =>
    rows
      .filter((r) => r.kind === k)
      .map((r) => r.username)
      .sort();
  return {
    requests: by('request'),
    /** Requests from people who opened your invite link: they agreed you can follow back in one tap. */
    invited: rows
      .filter((r) => r.kind === 'request' && r.via === 'invite_link')
      .map((r) => r.username)
      .sort(),
    following: by('following'),
    requested: by('requested'),
    followers: by('follower'),
    blocked: by('blocked'),
  };
}

// Data access -------------------------------------------------------------

function db() {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Social needs an account.');
  return supabase;
}

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(friendlyError(error.message));
  return data as T;
}

export function friendlyError(message: string): string {
  if (/no such user/.test(message)) return 'No one by that username.';
  if (/too many (find_user|request_follow|friends_activity|friends_feed|court_friends|username_check|invite_link|invite_rotate|follow_requests_context) attempts/.test(message))
    return 'That is a lot for now. Try again later.';
  if (/too many report attempts/.test(message))
    return 'You have sent a lot of reports today. Email hello@playpaume.com if it is urgent.';
  if (/too many follow/.test(message)) return 'That is a lot of requests for one day. Try again tomorrow.';
  if (/too many reports/.test(message))
    return 'You have sent a lot of reports today. Email hello@playpaume.com if it is urgent.';
  if (/18\+ and accepted terms/.test(message)) return 'Social needs a confirmed age and the community terms.';
  return 'That did not go through. Check your connection and try again.';
}

/** The signed-in user's social gate, refreshed whenever the screen regains focus. */
export function useSocialGate(): {
  gate: SocialGate | undefined;
  /** Whether the current terms are agreed (normally at sign-in); the gate then asks only the age. */
  termsAccepted: boolean | undefined;
  reload: () => Promise<void>;
} {
  const session = useSession();
  const [gate, setGate] = useState<SocialGate | undefined>(undefined);
  const [termsAccepted, setTermsAccepted] = useState<boolean | undefined>(undefined);
  const reload = useCallback(async () => {
    const supabase = getSupabase();
    if (!session || !supabase) return;
    const [{ data }, current] = await Promise.all([
      supabase
        .from('profiles')
        .select('username, age_band, terms_accepted_at, terms_version, suspended_at')
        .eq('id', session.user.id)
        .maybeSingle(),
      currentTermsVersion().catch(() => TERMS_VERSION),
    ]);
    if (data) {
      setGate(socialGate(data as GateProfile, current));
      setTermsAccepted(termsCurrent(data as GateProfile, current));
    }
  }, [session]);
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  return { gate: session ? gate : undefined, termsAccepted: session ? termsAccepted : undefined, reload };
}

/** Connections (requests, friends), loaded when the gate is ready. The feed is useFriendsFeed. */
export function useSocialData(ready: boolean) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const reload = useCallback(async () => {
    if (!ready) return;
    try {
      setConnections((await rpc<Connection[]>('my_connections')) ?? []);
    } catch {
      setConnections([]);
    }
  }, [ready]);
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  return { connections, reload };
}

export async function loadConnections(): Promise<Connection[]> {
  return (await rpc<Connection[]>('my_connections')) ?? [];
}
export async function findUser(username: string): Promise<{ username: string; relation: string } | null> {
  const rows = await rpc<{ username: string; relation: string }[]>('find_user', { p_username: username });
  return rows?.[0] ?? null;
}
export const requestFollow = (username: string) => rpc<string>('request_follow', { p_username: username });
export const respondFollow = (username: string, accept: boolean) =>
  rpc<void>('respond_follow', { p_username: username, p_accept: accept });
export const endFollow = (username: string) => rpc<void>('end_follow', { p_username: username });
export const blockUser = (username: string) => rpc<void>('block_user', { p_username: username });
export const unblockUser = (username: string) => rpc<void>('unblock_user', { p_username: username });
export async function reportCheckin(checkinId: string, reason: ReportReason) {
  const id = await rpc<string>('report_content', { p_kind: 'checkin', p_target: checkinId, p_reason: reason });
  alertModerators();
  return id;
}
/** `details` gives moderators the context the reporter saw (up to 500 characters, as the table allows). */
export async function reportUser(username: string, reason: ReportReason, details?: string) {
  await rpc<void>('report_user', {
    p_username: username,
    p_reason: reason,
    ...(details ? { p_details: details.slice(0, 500) } : {}),
  });
  alertModerators();
}

/**
 * Asks the report-alert function to email moderators about any unsent reports. Fire and
 * forget: the report is already saved, and a failed send is retried on the next report.
 */
export function alertModerators() {
  getSupabase()
    ?.functions.invoke('report-alert', { method: 'POST' })
    .catch(() => {});
}
/** Hides or shows one of your own check-ins in friends' activity (the only client write on check-ins). */
export async function setCheckinHidden(checkinId: string, hidden: boolean): Promise<void> {
  const { error } = await db().from('checkins').update({ hide_from_activity: hidden }).eq('id', checkinId);
  if (error) throw new Error(friendlyError(error.message));
}

/** Home courts: a muted court never appears in friends' activity, whenever you played there. */
export async function muteCourt(courtId: string): Promise<void> {
  const session = (await db().auth.getSession()).data.session;
  if (!session) throw new Error('Sign in first.');
  const { error } = await db().from('activity_court_mutes').insert({ user_id: session.user.id, court_id: courtId });
  if (error && !/duplicate/.test(error.message)) throw new Error(friendlyError(error.message));
}

export async function unmuteCourt(courtId: string): Promise<void> {
  const { error } = await db().from('activity_court_mutes').delete().eq('court_id', courtId);
  if (error) throw new Error(friendlyError(error.message));
}

/** Ids of the courts you muted (RLS returns only your own rows). Empty without a backend. */
export async function loadMutedCourts(): Promise<string[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.from('activity_court_mutes').select('court_id');
  if (error) throw new Error(friendlyError(error.message));
  return ((data ?? []) as { court_id: string }[]).map((r) => r.court_id);
}

/** Agreement to the server's current terms version (lib/legal/terms.ts). */
export const acceptTerms = () => acceptCurrentTerms();
/** What a player who says they are under 13 is told as the account goes (the privacy policy's promise). */
export const UNDER_13_MESSAGE = 'Paume is for people 13 and over. We have deleted this account.';

/**
 * Saves the age band (set_age_band: it can only go down from the app) and tells every screen at
 * once (lib/age/band.ts), so Friends hides and analytics stops for a teen without a reload.
 */
export async function setAgeBand(band: AgeBand): Promise<void> {
  await rpc<void>('set_age_band', { p_band: band });
  try {
    const userId = (await getSupabase()?.auth.getSession())?.data.session?.user.id;
    if (userId) noteAgeBand(userId, band);
  } catch {
    // Saved on the server; the next read of the profile picks it up.
  }
}

// Sheets ----------------------------------------------------------------------

/** A short list to pick from: an action sheet on iOS, an alert on Android. Cancel picks nothing. */
export function sheet(title: string, options: string[], destructive: number | undefined, onPick: (i: number) => void) {
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...options, 'Cancel'],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: destructive,
      },
      (i) => i < options.length && onPick(i),
    );
  } else {
    Alert.alert(title, undefined, [
      ...options.map((text, i) => ({
        text,
        style: i === destructive ? ('destructive' as const) : undefined,
        onPress: () => onPick(i),
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }
}

/**
 * Report or block from any item or profile (App Store 1.2). From a hit, pass `hitCode`: the
 * report names the hit, and the server adds the hit's own note for moderators.
 */
export function openSafetySheet(
  target: { username: string; checkinId?: string; hitCode?: string; details?: string },
  onBlocked: () => void,
) {
  sheet(target.username, ['Report', `Block ${target.username}`], 1, (i) => {
    if (i === 0) {
      sheet(
        'Why are you reporting this?',
        REPORT_REASONS.map((r) => r.label),
        undefined,
        async (j) => {
          const reason = REPORT_REASONS[j].value;
          try {
            if (target.hitCode) {
              await reportHit(target.hitCode, reason, target.username);
              alertModerators();
            } else if (target.checkinId) await reportCheckin(target.checkinId, reason);
            else await reportUser(target.username, reason, target.details);
            Alert.alert(
              'Report sent',
              `Thank you. ${REPORT_PROMISE} You can also block this account.`,
            );
          } catch (e) {
            Alert.alert('Report not sent', e instanceof Error ? e.message : undefined);
          }
        },
      );
    } else {
      Alert.alert(
        `Block ${target.username}?`,
        'They will not be able to find you or see your activity, and neither of you will follow the other. They are not told.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Block',
            style: 'destructive',
            onPress: async () => {
              try {
                await blockUser(target.username);
                onBlocked();
              } catch (e) {
                Alert.alert('Block failed', e instanceof Error ? e.message : undefined);
              }
            },
          },
        ],
      );
    }
  });
}
