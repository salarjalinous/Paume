import { CheckinError } from '@/lib/checkin/client';
import { CHECKIN_NETWORK_TIMEOUT_MS, withTimeout } from '@/lib/checkin/timeout';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('gives the network steps 8 seconds', () => {
  expect(CHECKIN_NETWORK_TIMEOUT_MS).toBe(8_000);
});

it('fails as offline and aborts the request when the work hangs', async () => {
  let signal: AbortSignal | undefined;
  const result = withTimeout((s) => {
    signal = s;
    return new Promise<string>(() => {});
  });
  const settled = result.catch((e: unknown) => e);
  await jest.advanceTimersByTimeAsync(7_999);
  expect(signal?.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  const error = await settled;
  expect(error).toBeInstanceOf(CheckinError);
  expect((error as CheckinError).offline).toBe(true);
  expect(signal?.aborted).toBe(true);
});

it('returns the result when the work finishes in time, and clears its timer', async () => {
  const result = withTimeout(() => new Promise<string>((resolve) => setTimeout(() => resolve('verified'), 3_000)));
  await jest.advanceTimersByTimeAsync(3_000);
  await expect(result).resolves.toBe('verified');
  expect(jest.getTimerCount()).toBe(0);
});

it('passes a failure from the work through unchanged', async () => {
  const boom = new CheckinError('Check-in failed (500).');
  await expect(withTimeout(() => Promise.reject(boom))).rejects.toBe(boom);
  expect(jest.getTimerCount()).toBe(0);
});

it('takes a custom limit', async () => {
  const settled = withTimeout(() => new Promise(() => {}), 100).catch((e: unknown) => e);
  await jest.advanceTimersByTimeAsync(100);
  expect(await settled).toMatchObject({ offline: true });
});
