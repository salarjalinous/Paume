import AsyncStorage from '@react-native-async-storage/async-storage';

import type { PermissionState } from './device';
import type { NotificationPrefs } from './kinds';

/**
 * When Paume may ask about notifications (Privacy item 4: prime before the OS prompt).
 * Only right after an action the notification is for: planning a hit, joining one, or
 * sending a friend invite. Never at launch and never on its own.
 */
export const PRIMER_REASONS = ['hit_planned', 'hit_joined', 'invite_sent'] as const;
export type PrimerReason = (typeof PRIMER_REASONS)[number];

/**
 * Every primer names all the kinds Paume may send once allowed, not only the one that
 * prompted it (App Store 5.1.1(iv), counsel review 2026-12-16).
 */
export const PRIMER_ALSO =
  "Plus reminders about your own play, like your streak or rating yesterday's court. Turn any off in Settings.";

/** The primer's one button. It leads straight to the OS prompt, so it says only that. */
export const PRIMER_BUTTON = 'Continue';

export const PRIMER_COPY: Record<PrimerReason, { title: string; body: string }> = {
  hit_planned: {
    title: 'Know when someone is in',
    body: `Paume can tell you when a player joins or drops out, and remind you two hours before. ${PRIMER_ALSO}`,
  },
  hit_joined: {
    title: 'Hear if plans change',
    body: `Paume can tell you if the host cancels, and remind you two hours before you play. ${PRIMER_ALSO}`,
  },
  invite_sent: {
    title: 'Know when they accept',
    body: `Paume can tell you when your friend accepts, and when someone asks to be your friend. ${PRIMER_ALSO}`,
  },
};

export const WEEKLY_COPY = {
  title: 'A Friday note?',
  body: 'On Fridays at 9 AM, up to three courts from your Want to play list or near where you play that are open that weekend. You can turn it off any time.',
};

/** After "Not now", wait a week before asking again, and stop after three. */
export const PRIMER_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const PRIMER_MAX_DISMISSALS = 3;

export type PrimerMemory = { dismissedAt: string | null; dismissals: number };

export function shouldOfferPrimer(o: {
  reason: string;
  permission: PermissionState | undefined;
  signedIn: boolean;
  memory: PrimerMemory;
  now: Date;
}): boolean {
  if (!(PRIMER_REASONS as readonly string[]).includes(o.reason)) return false;
  if (!o.signedIn || o.permission !== 'undetermined') return false;
  if (o.memory.dismissals >= PRIMER_MAX_DISMISSALS) return false;
  if (o.memory.dismissedAt) {
    const since = o.now.getTime() - Date.parse(o.memory.dismissedAt);
    if (Number.isFinite(since) && since < PRIMER_COOLDOWN_MS) return false;
  }
  return true;
}

/** The weekly note is off by default and asked about once, only with notifications on. */
export function shouldOfferWeekly(o: { permission: PermissionState | undefined; prefs: NotificationPrefs | null }): boolean {
  return o.permission === 'granted' && !!o.prefs && !o.prefs.weekly_open && o.prefs.weekly_prompted_at === null;
}

const MEMORY_KEY = 'paume.push.primer.v1';

export async function loadPrimerMemory(): Promise<PrimerMemory> {
  try {
    const raw = await AsyncStorage.getItem(MEMORY_KEY);
    const m = raw ? (JSON.parse(raw) as Partial<PrimerMemory>) : {};
    return {
      dismissedAt: typeof m.dismissedAt === 'string' ? m.dismissedAt : null,
      dismissals: typeof m.dismissals === 'number' ? m.dismissals : 0,
    };
  } catch {
    return { dismissedAt: null, dismissals: 0 };
  }
}

export async function recordPrimerDismissed(now: Date): Promise<PrimerMemory> {
  const m = await loadPrimerMemory();
  const next = { dismissedAt: now.toISOString(), dismissals: m.dismissals + 1 };
  await AsyncStorage.setItem(MEMORY_KEY, JSON.stringify(next)).catch(() => undefined);
  return next;
}
