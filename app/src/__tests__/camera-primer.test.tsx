import { fireEvent, render, screen } from '@testing-library/react-native';

import { CameraPrimer } from '@/components/photos/camera-primer';
import { CAMERA_BLOCKED, CAMERA_PRIMER } from '@/lib/photos/copy';

jest.mock('@/global.css', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// The add-photo screen's side of it (asking once, Settings, back) is in photos.test.tsx.

describe('CameraPrimer', () => {
  it('says the photo is optional and of the court or of you, with Continue and nothing else to press', async () => {
    const onContinue = jest.fn();
    await render(<CameraPrimer onContinue={onContinue} onOpenSettings={() => {}} onBack={() => {}} />);

    expect(screen.getByRole('header', { name: CAMERA_PRIMER.title })).toBeOnTheScreen();
    expect(screen.getByText(/of the court, or of you at the court/)).toBeOnTheScreen();
    expect(screen.getByText(/optional: your check-in counts without one/)).toBeOnTheScreen();
    expect(screen.getByText(/choose a photo from your library/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    // App Store 5.1.1: nothing here puts off the system's own question.
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('when blocked, points to Settings and the library instead of asking', async () => {
    const onOpenSettings = jest.fn();
    await render(<CameraPrimer blocked onContinue={() => {}} onOpenSettings={onOpenSettings} onBack={() => {}} />);

    expect(screen.getByRole('header', { name: CAMERA_BLOCKED.title })).toBeOnTheScreen();
    expect(screen.getByText(/still choose a photo from your library/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
  });

  it('copy has no em dashes, no ALL CAPS words and no trailing period on titles', () => {
    for (const text of [...Object.values(CAMERA_PRIMER), ...Object.values(CAMERA_BLOCKED)]) {
      expect(text).not.toContain(String.fromCharCode(0x2014));
      expect(text).not.toMatch(/\b[A-Z]{2,}\b/);
    }
    expect(CAMERA_PRIMER.title).not.toMatch(/\.$/);
    expect(CAMERA_BLOCKED.title).not.toMatch(/\.$/);
  });
});
