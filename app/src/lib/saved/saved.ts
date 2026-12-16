/**
 * Saved courts (docs/specs/saved-courts.md): a player's own "Want to play" and "Favorites"
 * lists. Private to the player (own-row RLS), never shown to friends, never in analytics
 * with the court. A saved row names one court row; the app treats it as saving the row's
 * whole venue (a Parks site and its bubble are one place). Pure functions.
 */

export type SavedKind = 'favorite' | 'want_to_play';

export const SAVED_KINDS: readonly SavedKind[] = ['want_to_play', 'favorite'];

export const SAVED_LABELS: Record<SavedKind, string> = { want_to_play: 'Want to play', favorite: 'Favorite' };

/** Longest note, the same as the database check. */
export const NOTE_MAX = 140;

export type SavedCourt = {
  courtId: string;
  kind: SavedKind;
  note: string | null;
  createdAt: string;
  /** The venue of the saved row, when it has one, so a twin row reads as saved too. */
  venueId: string | null;
};

/** Trimmed, at most NOTE_MAX characters, null when empty. */
export function cleanNote(note: string | null | undefined): string | null {
  const t = (note ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX).trim();
  return t ? t : null;
}

/** The saved rows of `kind` that stand for this court: the court itself or a row of its venue. */
export function matchingRows(
  saved: readonly SavedCourt[],
  courtId: string,
  kind: SavedKind,
  venueId: string | null = null,
): SavedCourt[] {
  return saved.filter((s) => s.kind === kind && (s.courtId === courtId || (venueId !== null && s.venueId === venueId)));
}

export function isSaved(
  saved: readonly SavedCourt[],
  courtId: string,
  kind: SavedKind,
  venueId: string | null = null,
): boolean {
  return matchingRows(saved, courtId, kind, venueId).length > 0;
}

/** The note on this court's saved rows (the newest one that has a note). */
export function noteFor(saved: readonly SavedCourt[], courtId: string, venueId: string | null = null): string | null {
  return (
    newestFirst(SAVED_KINDS.flatMap((k) => matchingRows(saved, courtId, k, venueId))).find((s) => s.note)?.note ?? null
  );
}

function newestFirst(rows: readonly SavedCourt[]): SavedCourt[] {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.courtId.localeCompare(b.courtId));
}

/** One list for Stadium or Home: newest first, one entry per venue. */
export function savedList(saved: readonly SavedCourt[], kind: SavedKind): SavedCourt[] {
  const seen = new Set<string>();
  const out: SavedCourt[] = [];
  for (const s of newestFirst(saved.filter((x) => x.kind === kind))) {
    const key = s.venueId ? `venue:${s.venueId}` : s.courtId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/** The rows after a toggle: removes every matching row, or adds one for this court. */
export function toggled(
  saved: readonly SavedCourt[],
  courtId: string,
  kind: SavedKind,
  venueId: string | null,
  now: Date = new Date(),
): SavedCourt[] {
  const match = new Set(matchingRows(saved, courtId, kind, venueId));
  if (match.size) return saved.filter((s) => !match.has(s));
  return [
    ...saved,
    { courtId, kind, note: noteFor(saved, courtId, venueId), createdAt: now.toISOString(), venueId },
  ];
}
