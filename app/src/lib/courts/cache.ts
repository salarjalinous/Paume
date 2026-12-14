import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court } from '@/lib/courts/types';

/**
 * Courts the app has already loaded this session, so a court page opens
 * without another request. Only visible courts are ever stored or returned (Rule 1).
 */
const seen = new Map<string, Court>();

export function rememberCourts(courts: readonly Court[]): void {
  for (const c of courts) if (isVisibleCourt(c)) seen.set(c.id, c);
}

export function findCourt(id: string): Court | null {
  const c = seen.get(id) ?? SAMPLE_COURTS.find((x) => x.id === id) ?? null;
  return c && isVisibleCourt(c) ? c : null;
}

export function clearCourtCacheForTests(): void {
  seen.clear();
}
