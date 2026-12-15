import { CheckinError } from './client';

/** How long the check-in's network steps (session, attest, verify) may take before we call it offline. */
export const CHECKIN_NETWORK_TIMEOUT_MS = 8_000;

/**
 * Runs `work` with an AbortSignal and rejects with an offline CheckinError if it
 * has not settled within `ms`, aborting the request. On one bar of signal a fetch
 * can hang for minutes; the player gets "No connection" and a retry instead.
 * The location fix is not inside this: it keeps its own timing.
 */
export function withTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number = CHECKIN_NETWORK_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new CheckinError('No connection.', true));
    }, ms);
  });
  return Promise.race([work(controller.signal), timeout]).finally(() => clearTimeout(timer));
}
