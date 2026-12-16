import { useCallback, useEffect, useMemo, useState } from 'react';

import { track } from '@/lib/analytics';
import { useSession } from '@/lib/auth/session';
import { invalidate, useTopicVersion } from '@/lib/data/refresh';
import { addSaved, loadSaved, removeSaved, setSavedNote } from '@/lib/saved/api';
import {
  isSaved as isSavedIn,
  matchingRows,
  noteFor as noteForIn,
  SAVED_KINDS,
  savedList,
  toggled,
  type SavedCourt,
  type SavedKind,
} from '@/lib/saved/saved';

export type SavedCourts = {
  /** signed-out: nothing is shown and a toggle asks for sign-in. */
  status: 'loading' | 'signed-out' | 'ready';
  /** Newest first, one entry per venue. */
  wantToPlay: SavedCourt[];
  favorites: SavedCourt[];
  error: string | null;
  isSaved: (courtId: string, kind: SavedKind, venueId?: string | null) => boolean;
  noteFor: (courtId: string, venueId?: string | null) => string | null;
  /** Adds the court to the list, or takes it (and its venue's rows) off. */
  toggle: (courtId: string, kind: SavedKind, venueId?: string | null) => Promise<void>;
  setNote: (courtId: string, note: string | null, venueId?: string | null) => Promise<void>;
};

type Loaded = { userId: string; rows: SavedCourt[]; error: string | null };

/**
 * The signed-in player's saved courts (docs/specs/saved-courts.md), for the court page's
 * Save control, Stadium's "Want to play" and "Favorites", and Home. Reloads after any save
 * (topic `saved`) and after a check-in (topic `checkins`): a verified check-in takes the
 * court off "Want to play" on the server (saved_courts_mark_played), so it moves to played
 * on its own. A toggle shows at once and every other screen reloads when it lands.
 * Signed out there is nothing, and one account's list never shows after a switch.
 */
export function useSavedCourts(): SavedCourts {
  const session = useSession();
  const userId = session?.user.id ?? null;
  const savedVersion = useTopicVersion('saved');
  const checkinsVersion = useTopicVersion('checkins');
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadSaved().then(
      (rows) => live && setLoaded({ userId, rows, error: null }),
      (e: unknown) =>
        live &&
        setLoaded((prev) => ({
          userId,
          rows: prev?.userId === userId ? prev.rows : [],
          error: e instanceof Error ? e.message : String(e),
        })),
    );
    return () => {
      live = false;
    };
  }, [userId, savedVersion, checkinsVersion]);

  const rows = useMemo(() => (loaded && loaded.userId === userId ? loaded.rows : []), [loaded, userId]);

  const toggle = useCallback(
    async (courtId: string, kind: SavedKind, venueId: string | null = null) => {
      if (!userId) return;
      const before = rows;
      const match = matchingRows(before, courtId, kind, venueId);
      setLoaded({ userId, rows: toggled(before, courtId, kind, venueId), error: null });
      try {
        if (match.length) await removeSaved([...new Set(match.map((s) => s.courtId))], kind);
        else await addSaved(courtId, kind, noteForIn(before, courtId, venueId));
        // Which list and which way, never the court (a saved list can reveal home courts).
        track('save_toggled', { list: kind, saved: match.length === 0 });
      } catch (e) {
        setLoaded({ userId, rows: before, error: e instanceof Error ? e.message : String(e) });
      } finally {
        invalidate('saved');
      }
    },
    [rows, userId],
  );

  const setNote = useCallback(
    async (courtId: string, note: string | null, venueId: string | null = null) => {
      if (!userId) return;
      const ids = [...new Set(SAVED_KINDS.flatMap((k) => matchingRows(rows, courtId, k, venueId)).map((s) => s.courtId))];
      if (!ids.length) return;
      try {
        await setSavedNote(ids, note);
      } catch (e) {
        setLoaded({ userId, rows, error: e instanceof Error ? e.message : String(e) });
      } finally {
        invalidate('saved');
      }
    },
    [rows, userId],
  );

  const status: SavedCourts['status'] =
    session === undefined ? 'loading' : !userId ? 'signed-out' : loaded?.userId === userId ? 'ready' : 'loading';

  return {
    status,
    wantToPlay: useMemo(() => savedList(rows, 'want_to_play'), [rows]),
    favorites: useMemo(() => savedList(rows, 'favorite'), [rows]),
    error: loaded?.userId === userId ? (loaded?.error ?? null) : null,
    isSaved: useCallback((c, k, v = null) => isSavedIn(rows, c, k, v), [rows]),
    noteFor: useCallback((c, v = null) => noteForIn(rows, c, v), [rows]),
    toggle,
    setNote,
  };
}
