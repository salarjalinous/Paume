import { GOOGLE_FAILED, parseOAuthRedirect, signInWithGoogle } from '@/lib/auth/google';

const mockAuth = {
  signInWithOAuth: jest.fn(),
  exchangeCodeForSession: jest.fn(),
};
jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({ auth: mockAuth }) }));
jest.mock('expo-linking', () => ({ createURL: (path: string) => `paume://${path}` }));
const mockOpen = jest.fn();
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: (...a: unknown[]) => mockOpen(...a) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.signInWithOAuth.mockResolvedValue({ data: { url: 'https://example.supabase.co/auth/v1/authorize?x=1' }, error: null });
  mockAuth.exchangeCodeForSession.mockResolvedValue({ error: null });
});

describe('parseOAuthRedirect', () => {
  it('reads the code', () => {
    expect(parseOAuthRedirect('paume://auth/callback?code=abc123')).toEqual({ code: 'abc123' });
  });
  it('reads an error description', () => {
    expect(parseOAuthRedirect('paume://auth/callback?error=access_denied&error_description=Denied')).toEqual({
      error: 'Denied',
    });
  });
  it('ignores the fragment and returns a fallback error with no code', () => {
    expect(parseOAuthRedirect('paume://auth/callback#access_token=x')).toEqual({
      error: 'Google did not finish signing you in.',
    });
  });
});

describe('signInWithGoogle', () => {
  it('opens the browser sheet on the app redirect and swaps the code for a session', async () => {
    mockOpen.mockResolvedValue({ type: 'success', url: 'paume://auth/callback?code=c1' });
    await expect(signInWithGoogle()).resolves.toBe('signed_in');
    expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        options: expect.objectContaining({ redirectTo: 'paume://auth/callback', skipBrowserRedirect: true }),
      }),
    );
    expect(mockOpen).toHaveBeenCalledWith(expect.stringContaining('/authorize'), 'paume://auth/callback');
    expect(mockAuth.exchangeCodeForSession).toHaveBeenCalledWith('c1');
  });
  it('returns canceled when the user closes the sheet', async () => {
    mockOpen.mockResolvedValue({ type: 'cancel' });
    await expect(signInWithGoogle()).resolves.toBe('canceled');
    expect(mockAuth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
  it('shows fixed copy, never the text in the redirect', async () => {
    mockOpen.mockResolvedValue({ type: 'success', url: 'paume://auth/callback?error_description=Call%20this%20number' });
    await expect(signInWithGoogle()).rejects.toThrow(GOOGLE_FAILED);
  });
  it('throws when Supabase cannot start the flow', async () => {
    mockAuth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { message: 'provider is not enabled' } });
    await expect(signInWithGoogle()).rejects.toThrow('provider is not enabled');
  });
});
