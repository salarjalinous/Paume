import { Platform } from 'react-native';

import type { AgeBand } from '@/lib/social/api';

/**
 * Apple's Declared Age Range (iOS 26+) through expo-age-range. The user shares
 * an age range, never a birth date. On older iOS the module reports an adult
 * for everyone, so we never call it there and fall back to the plain question.
 */
export type RangeResponse = { lowerBound: number | null; upperBound: number | null };

/** Maps a declared range to our age band. Null when the range does not settle 18+. */
export function bandFromRange(r: RangeResponse): AgeBand | null {
  if (r.lowerBound != null && r.lowerBound >= 18) return '18_plus';
  if (r.upperBound != null && r.upperBound < 13) return 'under_13';
  if (r.upperBound != null && r.upperBound < 18) return '13_17';
  if (r.lowerBound != null && r.lowerBound >= 13) return '13_17';
  return null;
}

export function declaredAgeRangeSupported(os = Platform.OS, version: string | number = Platform.Version): boolean {
  if (os !== 'ios') return false;
  return Number.parseInt(String(version), 10) >= 26;
}

/**
 * Asks iOS for the user's age range. Returns the band, or 'unavailable' when the
 * device cannot answer or the user declines, so the app can ask instead.
 */
export async function askDeviceAgeBand(): Promise<AgeBand | 'unavailable'> {
  if (!declaredAgeRangeSupported()) return 'unavailable';
  try {
    // Loaded lazily: the native module exists only in builds made after it was added.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requestAgeRangeAsync } = require('expo-age-range') as typeof import('expo-age-range');
    const r = await requestAgeRangeAsync({ threshold1: 13, threshold2: 18 });
    return bandFromRange(r) ?? 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/**
 * Band from a birth year, for devices without Declared Age Range. Worked out on
 * the device; the year is never sent. `hadBirthday` settles the year someone turns 18.
 */
/**
 * Why a typed birth year was refused, in words that match the mistake: a year still to
 * come, one too long ago, or not a year at all.
 */
export function birthYearProblem(typed: string, now: Date): string {
  const year = Number(typed.trim());
  const thisYear = now.getFullYear();
  if (!/^\d{4}$/.test(typed.trim()) || !Number.isInteger(year)) return 'Enter the four-digit year you were born, like 1990.';
  if (year > thisYear) return `${year} has not happened yet. Enter the year you were born.`;
  return `Enter the year you were born, between ${thisYear - 120} and ${thisYear}.`;
}

export function bandFromBirthYear(
  year: number,
  now: Date,
  hadBirthday: boolean | null,
): AgeBand | 'ask_birthday' | null {
  const thisYear = now.getFullYear();
  if (!Number.isInteger(year) || year < thisYear - 120 || year > thisYear) return null;
  const age = thisYear - year - (hadBirthday === false ? 1 : 0);
  if (thisYear - year === 18 && hadBirthday === null) return 'ask_birthday';
  if (thisYear - year === 13 && hadBirthday === null) return 'ask_birthday';
  if (age >= 18) return '18_plus';
  if (age >= 13) return '13_17';
  return 'under_13';
}
