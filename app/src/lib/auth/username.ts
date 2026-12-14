/** Mirrors the database rule: 3 to 20 of a-z, 0-9, underscore. Stored lowercase. */
export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

/** Returns a short reason the name is not allowed, or null if it is well formed. */
export function usernameProblem(input: string): string | null {
  const name = normalizeUsername(input);
  if (name.length < 3) return 'At least 3 characters.';
  if (name.length > 20) return 'At most 20 characters.';
  if (!USERNAME_PATTERN.test(name)) return 'Letters, numbers, and underscores only.';
  return null;
}
