import { fireEvent, render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import { Linking } from 'react-native';

import { GoogleMapsLogo, LOGO_CLEAR, LOGO_HEIGHT } from '@/components/google/google-maps-logo';
import { GooglePlaceSection } from '@/components/google/google-place-section';
import { CourtSheet } from '@/components/map/court-sheet';
import type { GooglePlace } from '@/lib/google/places';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';

jest.mock('@/global.css', () => ({}));

const place: GooglePlace = {
  rating: 4.3,
  ratingCount: 212,
  mapsUri: 'https://maps.google.com/?cid=1',
  photos: [
    {
      uri: 'https://lh3.googleusercontent.com/p1',
      width: 1200,
      height: 800,
      authors: [
        { name: 'Ana', uri: 'https://maps.google.com/contrib/1' },
        { name: 'Ben', uri: 'https://maps.google.com/contrib/2' },
        { name: 'Cy', uri: null },
      ],
      mapsUri: null,
    },
  ],
} as GooglePlace;

describe('Google block on the court page', () => {
  it('opens with the Google Maps attribution, labeled for screen readers', async () => {
    await render(<GooglePlaceSection place={place} loading={false} searchUrl="https://maps.google.com" />);
    const attribution = screen.getByTestId('google-attribution');
    expect(attribution.props.accessibilityLabel).toBe('Google Maps');
    // Until the official logo files are added, Google's allowed text fallback in Roboto.
    expect(attribution).toHaveTextContent('Google Maps');
    expect(attribution.props.numberOfLines).toBe(1);
  });

  it('credits every author of every photo, each linked to their profile', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<GooglePlaceSection place={place} loading={false} searchUrl="https://maps.google.com" />);
    expect(screen.getByTestId('google-photo-0-authors')).toHaveTextContent('Ana,Ben,Cy');
    expect(screen.getByRole('imagebutton', { name: 'Photo by Ana, Ben, Cy, open on Google Maps' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Ben, open profile' }));
    expect(open).toHaveBeenCalledWith('https://maps.google.com/contrib/2');
    // An author with no profile link is still named.
    expect(screen.getByTestId('google-photo-0-author-2')).toHaveTextContent('Cy');
    open.mockRestore();
  });

  it('shows the official logo, unmodified, 16 to 19 dp tall, when its files are in the app', async () => {
    expect(LOGO_HEIGHT).toBeGreaterThanOrEqual(16);
    expect(LOGO_HEIGHT).toBeLessThanOrEqual(19);
    expect(LOGO_CLEAR).toEqual({ top: 10, side: 10, bottom: 5 });
    await render(<GoogleMapsLogo assets={{ light: 1, dark: 2, aspect: 5 }} />);
    const logo = screen.getByTestId('google-attribution');
    expect(logo.props.accessibilityLabel).toBe('Google Maps');
    expect(logo.props.source).toBe(1);
    expect(logo.props.style).toEqual({ height: LOGO_HEIGHT, width: LOGO_HEIGHT * 5 });
  });
});

describe('the map never shows Google content', () => {
  it('the court sheet renders no Google block or attribution', async () => {
    await render(
      <CourtSheet
        court={{ ...SAMPLE_COURTS[0], distanceM: 400 }}
        distance="0.2 mi"
        score={{ score: 8.1, n: 30, lastRatedAt: '2026-12-10' }}
        onCheckIn={() => {}}
        onOpen={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByTestId('google-place')).toBeNull();
    expect(screen.queryByTestId('google-attribution')).toBeNull();
    expect(screen.queryByText(/Google/)).toBeNull();
  });

  it('no map file imports Google Places code (Places content on a map must be on a Google map)', () => {
    const src = path.join(__dirname, '..', '..', '..');
    const files = [
      path.join(src, 'components', 'map', 'court-sheet.tsx'),
      path.join(src, 'components', 'map', 'marker-images.ts'),
      path.join(src, 'app', '(tabs)', 'index.tsx'),
    ];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text).not.toMatch(/components\/google|lib\/google|use-google-place/);
    }
  });
});
