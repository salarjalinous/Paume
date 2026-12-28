import { useCallback, useSyncExternalStore } from 'react';

/**
 * One small invalidation bus for data that screens load and keep (docs/decisions.md,
 * 2026-12-16 shared refresh bus). iOS native tabs stay mounted, and the court page stays
 * mounted under the check-in and rank modals, so "load once on mount" goes stale. Each
 * kind of data has a version; a write bumps it and every hook that reads that data
 * reloads in place (keeping what it shows until the new answer lands).
 *
 * Dependency-free on purpose: a few topics and a counter do not need a query library.
 * Screens opt in to focus and foreground refreshes with the hooks in `use-refresh.ts`.
 */
export type Topic = 'checkins' | 'profile' | 'court-summary' | 'location' | 'ranking' | 'saved' | 'logged' | 'hitlog' | 'photos';

export const ALL_TOPICS: readonly Topic[] = [
  'checkins',
  'profile',
  'court-summary',
  'location',
  'ranking',
  'saved',
  'logged',
  'hitlog',
  'photos',
];

/** A focus or foreground refresh skips data reloaded more recently than this. Writes always reload. */
export const STALE_AFTER_MS = 30_000;

const versions: Record<Topic, number> = {
  checkins: 0,
  profile: 0,
  'court-summary': 0,
  location: 0,
  ranking: 0,
  saved: 0,
  logged: 0,
  hitlog: 0,
  photos: 0,
};
const refreshedAt: Record<Topic, number> = {
  checkins: 0,
  profile: 0,
  'court-summary': 0,
  location: 0,
  ranking: 0,
  saved: 0,
  logged: 0,
  hitlog: 0,
  photos: 0,
};
const listeners = new Set<() => void>();

/** Marks data as changed, so every screen showing it reloads. Call after a write. */
export function invalidate(...topics: Topic[]): void {
  if (!topics.length) return;
  const now = Date.now();
  for (const t of topics) {
    versions[t] += 1;
    refreshedAt[t] = now;
  }
  for (const l of [...listeners]) l();
}

/** Everything personal and everything derived from it: sign-in, sign-out, an account switch. */
export function invalidateAll(): void {
  invalidate(...ALL_TOPICS);
}

/** Invalidates the topics last reloaded more than `maxAgeMs` ago. Returns the ones it invalidated. */
export function refreshIfStale(topics: readonly Topic[], maxAgeMs = STALE_AFTER_MS): Topic[] {
  const now = Date.now();
  const stale = topics.filter((t) => now - refreshedAt[t] >= maxAgeMs);
  invalidate(...stale);
  return stale;
}

export function topicVersion(topic: Topic): number {
  return versions[topic];
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The topic's version, for a load effect's dependencies: the effect runs again when the
 * data is invalidated.
 */
export function useTopicVersion(topic: Topic): number {
  const get = useCallback(() => versions[topic], [topic]);
  return useSyncExternalStore(subscribe, get, get);
}

export function resetRefreshForTests(): void {
  for (const t of ALL_TOPICS) {
    versions[t] = 0;
    refreshedAt[t] = 0;
  }
}
