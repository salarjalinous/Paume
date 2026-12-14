import { normalizeUsername, usernameProblem } from '@/lib/auth/username';

describe('username', () => {
  it('normalizes to lowercase without spaces at the ends', () => {
    expect(normalizeUsername('  Salar_J ')).toBe('salar_j');
  });
  it('matches the database rule', () => {
    expect(usernameProblem('ab')).toBe('At least 3 characters.');
    expect(usernameProblem('a'.repeat(21))).toBe('At most 20 characters.');
    expect(usernameProblem('sal ar')).toBe('Letters, numbers, and underscores only.');
    expect(usernameProblem('héloïse')).toBe('Letters, numbers, and underscores only.');
    expect(usernameProblem('Salar_99')).toBeNull();
  });
});
