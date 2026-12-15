import { act, renderHook } from '@testing-library/react-native';

import { useGooglePlace } from '@/hooks/use-google-place';
import { googleMapsSearchUrl, loadGooglePlace, parsePlace, wantsGoogle } from '@/lib/google/places';

const mockInvoke = jest.fn();
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

describe('Google place content', () => {
  afterEach(() => {
    mockClient.value = null;
    mockInvoke.mockReset();
  });

  it('shows only while Paume players have little to say', () => {
    expect(wantsGoogle({ ratings: 0, scorePlayers: 0 })).toBe(true);
    expect(wantsGoogle({ ratings: 9, scorePlayers: 9 })).toBe(true);
    expect(wantsGoogle({ ratings: 10, scorePlayers: 0 })).toBe(false);
    expect(wantsGoogle({ ratings: 0, scorePlayers: 10 })).toBe(false);
  });

  it('keeps well-formed fields and only https links', () => {
    const p = parsePlace({
      name: 'Courts',
      rating: 4.1,
      ratingCount: 9,
      mapsUri: 'http://insecure',
      photos: [
        { uri: 'https://lh3.googleusercontent.com/a', width: 10, height: 5, authors: [{ name: 'Ana', uri: 'javascript:x' }, { nope: 1 }] },
        { uri: 'file:///etc/passwd' },
      ],
    })!;
    expect(p.mapsUri).toBeNull();
    expect(p.photos).toHaveLength(1);
    expect(p.photos[0].authors).toEqual([{ name: 'Ana', uri: null }]);
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace('x')).toBeNull();
  });

  it('asks the court-google function with only the court id', async () => {
    mockClient.value = { functions: { invoke: mockInvoke } };
    mockInvoke.mockResolvedValue({ data: { place: { rating: 4, ratingCount: 3, photos: [] } }, error: null });
    const p = await loadGooglePlace('c1');
    expect(mockInvoke).toHaveBeenCalledWith('court-google', { method: 'POST', body: { court_id: 'c1' } });
    expect(p?.rating).toBe(4);
    mockInvoke.mockResolvedValue({ data: null, error: new Error('down') });
    expect(await loadGooglePlace('c1')).toBeNull();
    mockInvoke.mockResolvedValue({ data: { place: null, disabled: true }, error: null });
    expect(await loadGooglePlace('c1')).toBeNull();
  });

  it('without a backend there is nothing to load', async () => {
    expect(await loadGooglePlace('c1')).toBeNull();
  });

  it('builds a free Google Maps search link', () => {
    const url = googleMapsSearchUrl({ name: 'McCarren Park & Co', borough: 'Brooklyn', location: { latitude: 0, longitude: 0 } });
    expect(url).toBe('https://www.google.com/maps/search/?api=1&query=McCarren%20Park%20%26%20Co%2C%20Brooklyn');
  });

  it('loads once per page view, and not at all when not wanted', async () => {
    const load = jest.fn().mockResolvedValue({ name: null, rating: 4, ratingCount: 1, mapsUri: null, photos: [] });
    const { result, rerender } = await renderHook(({ wanted }: { wanted: boolean }) => useGooglePlace('c1', wanted, load), {
      initialProps: { wanted: false },
    });
    expect(load).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    await rerender({ wanted: true });
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.place?.rating).toBe(4);
    expect(result.current.loading).toBe(false);
  });
});
