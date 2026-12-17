/**
 * Push notification kinds (docs/specs/notifications.md). The database has one switch per
 * kind in notification_prefs; the defaults here match its column defaults.
 *
 * Paume never notifies about a check-in, so no notification says where a friend is or was.
 */
export const NOTIFICATION_KINDS = [
  'friend_request',
  'friend_accepted',
  'hit_joined',
  'hit_left',
  'hit_cancelled',
  'hit_reminder',
  'weekly_open',
  'court_alert',
  'rate_nudge',
  'streak_reminder',
  'permit_reminder',
] as const;

/**
 * Planning kinds (20261228400000_alerts_permits.sql): never delivered between 9 PM and 8 AM
 * New York, whatever the quiet hours switch says, and capped per day on the server.
 */
export const PLANNING_KINDS: readonly NotificationKind[] = ['court_alert', 'rate_nudge', 'streak_reminder', 'permit_reminder'];

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationPrefs = Record<NotificationKind, boolean> & {
  weekly_prompted_at: string | null;
  quiet_hours: boolean;
};

export const DEFAULT_PREFS: NotificationPrefs = {
  friend_request: true,
  friend_accepted: true,
  hit_joined: true,
  hit_left: true,
  hit_cancelled: true,
  hit_reminder: true,
  weekly_open: false,
  court_alert: true,
  rate_nudge: true,
  streak_reminder: true,
  permit_reminder: true,
  weekly_prompted_at: null,
  quiet_hours: true,
};

export type KindGroup = { title: string; kinds: { kind: NotificationKind; label: string; detail: string }[] };

/** The settings page, in order. */
export const KIND_GROUPS: KindGroup[] = [
  {
    title: 'Friends',
    kinds: [
      { kind: 'friend_request', label: 'Friend requests', detail: 'Someone asks to be your friend.' },
      { kind: 'friend_accepted', label: 'Accepted requests', detail: 'Someone accepts, or follows you back.' },
    ],
  },
  {
    title: 'Hits',
    kinds: [
      { kind: 'hit_joined', label: 'Someone joins', detail: 'A player says they are in for a hit you planned.' },
      { kind: 'hit_left', label: 'Someone drops out', detail: 'A player who was in cannot make it.' },
      { kind: 'hit_cancelled', label: 'Hit cancelled', detail: 'The host calls off a hit you are in.' },
      { kind: 'hit_reminder', label: 'Reminders', detail: 'Two hours before a hit you planned or joined.' },
    ],
  },
  {
    title: 'Courts',
    kinds: [
      {
        kind: 'weekly_open',
        label: 'Open this weekend',
        detail: 'Fridays at 9 AM, up to three courts from your Want to play list or near where you play.',
      },
      {
        kind: 'court_alert',
        label: 'Saved court changes',
        detail: 'A court you saved reopens, or its listed hours or prices change. At most once a week per court.',
      },
    ],
  },
  {
    title: 'Your play',
    kinds: [
      {
        kind: 'rate_nudge',
        label: 'Rate yesterday\'s court',
        detail: 'The morning after a verified check-in you have not rated, while ratings are still open.',
      },
      {
        kind: 'streak_reminder',
        label: 'Saturday streak reminder',
        detail: 'Saturdays at 9 AM, only when a streak of two weeks or more would end without a match this weekend.',
      },
      {
        kind: 'permit_reminder',
        label: 'Permit reminder',
        detail: 'One note a week before the season permit in your wallet runs out.',
      },
    ],
  },
];

/** A stored row (or nothing) with the defaults filled in. */
export function withDefaults(row: Partial<Record<string, unknown>> | null | undefined): NotificationPrefs {
  const out: NotificationPrefs = { ...DEFAULT_PREFS };
  if (!row) return out;
  for (const k of NOTIFICATION_KINDS) if (typeof row[k] === 'boolean') out[k] = row[k] as boolean;
  if (typeof row.quiet_hours === 'boolean') out.quiet_hours = row.quiet_hours;
  if (typeof row.weekly_prompted_at === 'string') out.weekly_prompted_at = row.weekly_prompted_at;
  return out;
}

/**
 * Sent only to an account known to be 18 or over (notification_wanted, 20261231000000_age_13_plus.sql;
 * founder decision 2026-12-17): no streak reminders for teens (Connecticut) or before the age is
 * answered, and no friend or hit notifications (teens have neither). Saved court changes, rating
 * nudges, permit reminders and the weekly note stay: they are about the player's own play.
 */
export const ADULT_ONLY_KINDS: readonly NotificationKind[] = [
  'friend_request',
  'friend_accepted',
  'hit_joined',
  'hit_left',
  'hit_cancelled',
  'hit_reminder',
  'streak_reminder',
];

/** The settings page for this account: without the adult-only switches unless it is 18 or over. */
export function kindGroupsFor(adult: boolean): KindGroup[] {
  if (adult) return KIND_GROUPS;
  return KIND_GROUPS.map((g) => ({ ...g, kinds: g.kinds.filter((k) => !ADULT_ONLY_KINDS.includes(k.kind)) })).filter(
    (g) => g.kinds.length > 0,
  );
}
