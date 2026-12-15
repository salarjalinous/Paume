import type { Court } from '@/lib/courts/types';
import { surfaceFamily } from '@/lib/courts/types';

import type { CourtType } from './events';

/** The `court_opened` payload: surface family, access, and indoor. Never the court id or its place. */
export function courtType(c: Pick<Court, 'surfaces' | 'access' | 'indoor'>): CourtType {
  const surface = c.surfaces.map(surfaceFamily).find((f) => f !== null) ?? 'unknown';
  return { surface, access: c.access, indoor: c.indoor };
}
