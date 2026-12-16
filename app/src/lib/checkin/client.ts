import { invalidate } from '@/lib/data/refresh';
import { getSupabase } from '@/lib/supabase';

import type { AppAttestField, RegisterOutcome } from './attest';
import type { CheckinSession, CheckinSignals, VerifyResponse } from './types';

export class CheckinError extends Error {
  constructor(
    message: string,
    readonly offline = false,
  ) {
    super(message);
  }
}

function functionsUrl(name: string): string {
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!base) throw new CheckinError('Check-in is not configured in this build.');
  return `${base.replace(/\/$/, '')}/functions/v1/${name}`;
}

async function authHeaders(): Promise<Record<string, string>> {
  const supabase = getSupabase();
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : null;
  if (!token) throw new CheckinError('Sign in to check in.');
  return { authorization: `Bearer ${token}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' };
}

async function post(name: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(functionsUrl(name), { method: 'POST', ...init });
  } catch {
    throw new CheckinError('No connection.', true);
  }
}

export async function startCheckinSession(signal?: AbortSignal): Promise<CheckinSession> {
  const res = await post('checkin-session', { headers: await authHeaders(), signal });
  if (res.status === 429) throw new CheckinError('Lots of check-ins lately. Try again in a few minutes.');
  if (!res.ok) throw new CheckinError(`Could not start a check-in (${res.status}).`);
  return res.json();
}

/** The signed-in user's id, or null. */
export async function currentUserId(): Promise<string | null> {
  const supabase = getSupabase();
  return supabase ? ((await supabase.auth.getSession()).data.session?.user.id ?? null) : null;
}

/** Registers an attested App Attest key (register-attest). 'rejected' means start over with a new key. */
export async function registerAttestKey(body: {
  key_id: string;
  attestation: string;
  session_id: string;
}): Promise<RegisterOutcome> {
  const res = await post('register-attest', {
    headers: { ...(await authHeaders()), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.ok) return 'ok';
  const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
  return res.status === 400 || error === 'key_registered_to_another_account' ? 'rejected' : 'retry';
}

/**
 * Sends the signals; the server scores and records the check-in.
 * `attest` signs the exact signals string being sent (iOS App Attest); it may return null.
 * `signal` aborts the request (the flow's timeout); an abort reads as offline.
 */
export async function submitCheckin(
  signals: CheckinSignals,
  attest?: (rawSignals: string) => Promise<AppAttestField | null>,
  signal?: AbortSignal,
): Promise<VerifyResponse> {
  const rawSignals = JSON.stringify(signals);
  const appAttest = attest ? await attest(rawSignals).catch(() => null) : null;
  // `signals` travels as the exact string the assertion covers, so the server hashes the same bytes.
  const body: { signals: string; app_attest?: string } = { signals: rawSignals };
  if (appAttest) body.app_attest = JSON.stringify(appAttest);
  const res = await post('verify-checkin', {
    headers: { ...(await authHeaders()), 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new CheckinError(`Check-in failed (${res.status}).`);
  const result: VerifyResponse = await res.json();
  // Home, Stadium, the check-ins list and the court page's busyness all change with a check-in.
  if (result.status !== 'rejected') invalidate('checkins', 'court-summary');
  return result;
}
