import { getCourtsByIds } from '@/lib/courts/repository';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court } from '@/lib/courts/types';

/**
 * Courts the app has already loaded this session, so a court page opens
 * without another request. Only visible courts are ever stored or returned (Rule 1).
 */
const seen = new Map<string, Court>();
/** Ids the server answered with nothing (hidden or unknown), so they are not asked for again this session. */
const absent = new Set<string>();
/** Requests in flight, by id, so two screens asking at once share one request. */
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

/**
 * An immutable view of the cache for React. A new object on every change, so a
 * component (or the React Compiler's memoization) that reads through it sees new
 * courts arrive; reading the module-level map directly would be memoized away.
 */
export type CourtCacheSnapshot = {
  version: number;
  find: (id: string) => Court | null;
  isAbsent: (id: string) => boolean;
};

function makeSnapshot(v: number): CourtCacheSnapshot {
  // Fresh functions per snapshot: a memoized `find(id)` must not outlive the cache it read.
  return { version: v, find: (id) => findCourt(id), isAbsent: (id) => isKnownAbsent(id) };
}

let snapshot = makeSnapshot(version);

function changed(): void {
  version += 1;
  snapshot = makeSnapshot(version);
  for (const l of listeners) l();
}

export function rememberCourts(courts: readonly Court[]): void {
  let added = false;
  for (const c of courts) {
    if (!isVisibleCourt(c)) continue;
    seen.set(c.id, c);
    absent.delete(c.id);
    added = true;
  }
  if (added) changed();
}

export function findCourt(id: string): Court | null {
  const c = seen.get(id) ?? SAMPLE_COURTS.find((x) => x.id === id) ?? null;
  return c && isVisibleCourt(c) ? c : null;
}

/** True when the server already said it has no public court with this id. */
export function isKnownAbsent(id: string): boolean {
  return absent.has(id);
}

/**
 * Returns the visible courts among `ids`, fetching only the ones not loaded yet.
 * Fetched courts are remembered. Rejects when the request fails, so callers can tell
 * "not public" from "offline".
 */
export async function ensureCourts(ids: readonly string[]): Promise<Court[]> {
  const wanted = [...new Set(ids)].filter(Boolean);
  const missing = wanted.filter((id) => !findCourt(id) && !absent.has(id) && !inflight.has(id));
  if (missing.length) {
    const request = getCourtsByIds(missing).then((courts) => {
      rememberCourts(courts);
      const found = new Set(courts.map((c) => c.id));
      for (const id of missing) if (!found.has(id)) absent.add(id);
      changed();
    });
    const settled = request.finally(() => {
      for (const id of missing) inflight.delete(id);
    });
    for (const id of missing) inflight.set(id, settled);
  }
  await Promise.all([...new Set(wanted.map((id) => inflight.get(id)).filter((p) => p !== undefined))]);
  return wanted.map(findCourt).filter((c): c is Court => c !== null);
}

/** For useSyncExternalStore: re-render when the cache changes. */
export function subscribeCourts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function courtCacheVersion(): number {
  return version;
}

/** For useSyncExternalStore: the current snapshot, stable until the cache changes. */
export function courtCacheSnapshot(): CourtCacheSnapshot {
  return snapshot;
}

export function clearCourtCacheForTests(): void {
  seen.clear();
  absent.clear();
  inflight.clear();
  changed();
}
