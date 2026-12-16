import * as Sharing from 'expo-sharing';
import type { ComponentRef, RefObject } from 'react';
import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

/**
 * The stamp share card (docs/specs/app-structure.md, "Share"): an image of the
 * "lusi hic" stamp with the username, the date and the court's public name. Nothing else
 * goes in it: no time of day, no coordinates, no court id. It is made only when the
 * player taps Share, and only for a verified check-in.
 */
export type StampShare = { username: string | null; isoDate: string; court: string };

/** What a share card needs from a check-in. Pending and rejected check-ins are not shared. */
export function stampShareProps(c: {
  username: string | null;
  status: string;
  playedOn: string;
  courtName: string;
}): StampShare | null {
  if (c.status !== 'verified') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.playedOn) || !c.courtName.trim()) return null;
  return { username: c.username, isoDate: c.playedOn, court: c.courtName.trim() };
}

/** Route params for the share screen (`app/share-stamp.tsx`). */
export function stampShareParams(s: StampShare): { date: string; court: string } {
  return { date: s.isoDate, court: s.court };
}

/** Reads the share screen's params back, or null if they are not a stamp. */
export function stampFromParams(
  username: string | null,
  params: { date?: string | string[]; court?: string | string[] },
): StampShare | null {
  const date = typeof params.date === 'string' ? params.date : '';
  const court = typeof params.court === 'string' ? params.court : '';
  return stampShareProps({ username, status: 'verified', playedOn: date, courtName: court });
}

export type ShareOutcome = 'shared' | 'unavailable';

/**
 * Captures the card as a PNG (react-native-view-shot, Expo's documented `captureRef`)
 * and opens the share sheet (expo-sharing). The file sits in the app's cache. The year in
 * review card (app/year.tsx) goes out the same way.
 */
export async function shareStampImage(
  card: RefObject<ComponentRef<typeof View> | null>,
  dialogTitle = 'Share your stamp',
): Promise<ShareOutcome> {
  if (!(await Sharing.isAvailableAsync())) return 'unavailable';
  const uri = await captureRef(card, { format: 'png', quality: 1, result: 'tmpfile' });
  await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle });
  return 'shared';
}
