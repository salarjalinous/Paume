import { CheckinError, startCheckinSession, submitCheckin } from '@/lib/checkin/client';
import type { CheckinSignals } from '@/lib/checkin/types';

jest.mock('@/lib/supabase', () => ({
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } }),
}));

const signals: CheckinSignals = {
  session_id: 's1',
  court_id: null,
  checked_in_at: '2027-01-14T15:00:00Z',
  fix: { lat: 40.7208, lng: -73.9507, accuracy_m: 8, at: '2027-01-14T14:59:58Z', mocked: false },
};

let fetchMock: jest.Mock;
beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 'pending' }) }));
  global.fetch = fetchMock as unknown as typeof fetch;
});

it('sends signals as the exact JSON string, in a JSON body, with the user token', async () => {
  await submitCheckin(signals);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://example.supabase.co/functions/v1/verify-checkin');
  expect(init.headers.authorization).toBe('Bearer t');
  const body = JSON.parse(init.body);
  expect(body.signals).toBe(JSON.stringify(signals));
  expect(body.app_attest).toBeUndefined();
});

it('adds the App Attest assertion as its own field over the exact signals string', async () => {
  const attest = jest.fn(async () => ({ key_id: 'k', assertion: 'a' }));
  await submitCheckin(signals, attest);
  expect(attest).toHaveBeenCalledWith(JSON.stringify(signals));
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(JSON.parse(body.app_attest)).toEqual({ key_id: 'k', assertion: 'a' });
});

it('still sends the check-in when attestation fails', async () => {
  await submitCheckin(signals, async () => {
    throw new Error('no enclave');
  });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).app_attest).toBeUndefined();
});

it('reports a thrown fetch as offline, and a server error as not offline', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
  await expect(submitCheckin(signals)).rejects.toMatchObject({ offline: true });
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
  const e = await submitCheckin(signals).catch((x) => x);
  expect(e).toBeInstanceOf(CheckinError);
  expect(e.offline).toBe(false);
});

it('explains a rate-limited session plainly', async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: 'rate_limited' }) });
  await expect(startCheckinSession()).rejects.toThrow(/Lots of check-ins/);
});
