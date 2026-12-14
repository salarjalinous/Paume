/**
 * How old a GPS fix may be when the player taps "I played here". iOS often
 * delivers a cached fix from earlier as the first update, so an older fix says
 * where the phone was, not where the player is. The server caps anything over
 * 120 s at pending (stale_fix in supabase/functions/_shared/score.ts) and
 * gives full session credit only to fixes under 30 s.
 */
export const FIX_MAX_AGE_MS = 30_000;

type Fix = { timestamp: number };

/** The fix if it is recent enough to vouch for the check-in, otherwise null. */
export function freshFix<T extends Fix>(fix: T | null | undefined, now = Date.now()): T | null {
  if (!fix || !Number.isFinite(fix.timestamp)) return null;
  const age = now - fix.timestamp;
  // A fix from the future means clock trouble: do not trust it either.
  return age <= FIX_MAX_AGE_MS && age >= -5_000 ? fix : null;
}
