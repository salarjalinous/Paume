import { fireEvent, render, screen } from '@testing-library/react-native';

import { CourtSheet } from '@/components/map/court-sheet';
import { MARKER_IMAGES } from '@/components/map/marker-images';
import { SurfaceColors } from '@/constants/theme';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';

jest.mock('@/global.css', () => ({}));

const court: NearbyCourt = { ...SAMPLE_COURTS[0], distanceM: 950 };

describe('CourtSheet', () => {
  it('shows the court, its status, and both actions', async () => {
    const onCheckIn = jest.fn();
    const onOpen = jest.fn();
    await render(
      <CourtSheet court={court} distance="0.6 mi" onCheckIn={onCheckIn} onOpen={onOpen} onClose={() => {}} />,
    );
    expect(screen.getByText(court.name)).toBeTruthy();
    expect(screen.getByText(/0.6 mi/)).toBeTruthy();
    // Count and surface are set bold on their own line, players choose by them.
    expect(screen.getByText(`${court.courtCount} courts`)).toBeTruthy();
    expect(screen.getByTestId('court-facts')).toHaveTextContent(/Hard|clay|Grass/);
    await fireEvent.press(screen.getByTestId('court-sheet-checkin'));
    await fireEvent.press(screen.getByTestId('court-sheet-open'));
    expect(onCheckIn).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalled();
  });

  it('says New instead of a score with too few ratings (Rule 2)', async () => {
    await render(
      <CourtSheet
        court={court}
        distance={null}
        score={{ score: 9.2, n: 3, lastRatedAt: null }}
        onCheckIn={() => {}}
        onOpen={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText('9.2')).toBeNull();
    expect(screen.getByText('New')).toBeTruthy();
  });
});

it('has a marker image for every surface', () => {
  for (const s of Object.keys(SurfaceColors)) {
    expect(MARKER_IMAGES[`court-${s}` as keyof typeof MARKER_IMAGES]).toBeDefined();
  }
});
