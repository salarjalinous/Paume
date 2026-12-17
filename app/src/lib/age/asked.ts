/**
 * The sign-up age step is asked once per account on this phone (app/age.tsx). On iOS 26+ only
 * Apple's Declared Age Range can answer it, so a person who declines Apple's prompt can choose
 * "Not now": the band stays unanswered (no analytics, no streak reminders, no Friends until the
 * Friends gate asks again), and this note keeps the launch check from asking on every launch.
 * Kept on the phone only.
 */
const KEY_PREFIX = 'paume.age.skipped.v1:';

type Storage = typeof import('@react-native-async-storage/async-storage').default;

function storage(): Storage | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as { default?: Storage } & Storage;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

export async function ageSkipped(userId: string): Promise<boolean> {
  try {
    return (await storage()?.getItem(KEY_PREFIX + userId)) === '1';
  } catch {
    return false;
  }
}

export async function noteAgeSkipped(userId: string): Promise<void> {
  try {
    await storage()?.setItem(KEY_PREFIX + userId, '1');
  } catch {
    // Asked again next launch; nothing else depends on it.
  }
}
