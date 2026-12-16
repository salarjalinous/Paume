/**
 * Small, pure property builders for analytics events, so the call sites stay one line and
 * tests can check exactly what goes out (docs/analytics.md).
 */

/** How many rating questions a saved payload answered (amenities count as one). Never the answers. */
export function answeredCount(payload: Record<string, unknown> | null | undefined): number {
  return payload ? Object.keys(payload).length : 0;
}
