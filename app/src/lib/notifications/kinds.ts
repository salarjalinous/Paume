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
] as const;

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
