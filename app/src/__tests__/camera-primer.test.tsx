import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { CameraPrimer } from '@/components/photos/camera-primer';
import { CAMERA_BLOCKED, CAMERA_PRIMER } from '@/lib/photos/copy';

jest.mock('@/global.css', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockBack = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ back: mockBack }) }));
const mockGetPermission = jest.fn();
const mockRequestPermission = jest.fn();
jest.mock('expo-image-picker', () => ({
  getCameraPermissionsAsync: () => mockGetPermission(),
  requestCameraPermissionsAsync: () => mockRequestPermission(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const CameraPrimerScreen = require('@/app/camera-primer').default as () => React.JSX.Element;

const undetermined = { status: 'undetermined', granted: false, canAskAgain: true, expires: 'never' };
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
const deniedForGood = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' };

beforeEach(() => {
  mockBack.mockReset();
  mockGetPermission.mockReset().mockResolvedValue(undetermined);
  mockRequestPermission.mockReset().mockResolvedValue(granted);
});

describe('CameraPrimer', () => {
  it('says the photo is optional and of the court or of you, with Continue and Not now', async () => {
    const onContinue = jest.fn();
    const onNotNow = jest.fn();
    await render(<CameraPrimer onContinue={onContinue} onOpenSettings={() => {}} onNotNow={onNotNow} />);

    expect(screen.getByRole('header', { name: CAMERA_PRIMER.title })).toBeOnTheScreen();
    expect(screen.getByText(/of the court, or of you at the court/)).toBeOnTheScreen();
    expect(screen.getByText(/optional: your check-in counts without one/)).toBeOnTheScreen();
    expect(screen.getByText(/choose a photo from your library/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(onNotNow).toHaveBeenCalledTimes(1);
  });

  it('when blocked, points to Settings and the library instead of asking', async () => {
    const onOpenSettings = jest.fn();
    await render(<CameraPrimer blocked onContinue={() => {}} onOpenSettings={onOpenSettings} onNotNow={() => {}} />);

    expect(screen.getByRole('header', { name: CAMERA_BLOCKED.title })).toBeOnTheScreen();
    expect(screen.getByText(/still choose a photo from your library/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Not now' })).toBeOnTheScreen();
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

describe('camera primer screen', () => {
  it('never asks for the camera until Continue is tapped', async () => {
    await render(<CameraPrimerScreen />);
    await waitFor(() => expect(mockGetPermission).toHaveBeenCalled());
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  it('Continue asks for the camera once, then closes', async () => {
    await render(<CameraPrimerScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  });

  it('Not now closes without asking', async () => {
    await render(<CameraPrimerScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('a denial the system will not ask again shows the Settings version and stays open', async () => {
    mockRequestPermission.mockResolvedValue(deniedForGood);
    await render(<CameraPrimerScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('header', { name: CAMERA_BLOCKED.title })).toBeOnTheScreen();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('already blocked: opens straight to Settings, which opens the system settings', async () => {
    mockGetPermission.mockResolvedValue(deniedForGood);
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await render(<CameraPrimerScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Open Settings' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  it('a failed prompt closes like Not now', async () => {
    mockRequestPermission.mockRejectedValue(new Error('no activity'));
    await render(<CameraPrimerScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  });
});
