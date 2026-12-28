import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Linking, Platform } from 'react-native';

import AddPhotoScreen from '@/app/photo/[checkinId]';
import { CheckinPhotos } from '@/components/photos/checkin-photos';
import { CourtGallery } from '@/components/photos/court-gallery';
import { FriendPhotos } from '@/components/photos/friend-photos';
import { useCourtGallery, useFriendPhotos, useMyPhotos } from '@/hooks/use-photos';
import { track } from '@/lib/analytics';
import { resetRefreshForTests } from '@/lib/data/refresh';
import * as api from '@/lib/photos/api';
import type { GalleryPhoto, MyPhoto, PhotoOptions } from '@/lib/photos/types';
import { blockUser } from '@/lib/social/api';

// Photos on screen (docs/specs/photos.md): adding one, the player's own, friends' and the gallery.

jest.mock('@/global.css', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => ({ checkinId: 'c1' }),
  useFocusEffect: () => {},
  Link: 'Link',
}));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
const mockAuth: { session: { user: { id: string } } | null } = { session: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockAuth.session }));
const mockFlags: Record<string, boolean> = {};
jest.mock('@/lib/analytics', () => ({
  track: jest.fn(),
  getAnalytics: () => ({ getFeatureFlag: (f: string) => mockFlags[f], onFeatureFlags: () => () => {} }),
}));
jest.mock('@/lib/photos/api', () => ({
  ...jest.requireActual('@/lib/photos/api'),
  loadPhotoOptions: jest.fn(),
  loadMyPhotos: jest.fn(),
  loadFriendPhotos: jest.fn(),
  loadCourtGallery: jest.fn(),
  addPhoto: jest.fn(),
  setPhotoSharing: jest.fn(),
  deletePhoto: jest.fn(),
  reportPhoto: jest.fn(),
  fullUrl: jest.fn(async () => 'https://files.test/full.jpg'),
}));
jest.mock('@/lib/social/api', () => ({ ...jest.requireActual('@/lib/social/api'), blockUser: jest.fn(async () => {}) }));
const mockPick = jest.fn();
const mockPrepare = jest.fn();
jest.mock('@/lib/photos/prepare', () => ({
  pickPhoto: (...a: unknown[]) => mockPick(...a),
  preparePhoto: (...a: unknown[]) => mockPrepare(...a),
  discard: jest.fn(),
}));
const mockPermission = { get: jest.fn(), request: jest.fn() };
jest.mock('expo-image-picker', () => ({
  getCameraPermissionsAsync: () => mockPermission.get(),
  requestCameraPermissionsAsync: () => mockPermission.request(),
}));

const mocked = api as jest.Mocked<typeof api>;
const all: PhotoOptions = {
  checkinId: 'c1',
  venueForbids: false,
  camera: ['court', 'me'],
  library: ['court', 'me'],
  gallery: true,
};
const mine = (over: Partial<MyPhoto> = {}): MyPhoto => ({
  id: 'p1',
  checkinId: 'c1',
  kind: 'court',
  source: 'camera',
  state: 'ready',
  shareFriends: true,
  galleryOptIn: false,
  galleryState: 'none',
  width: 1600,
  height: 1200,
  thumbUrl: 'https://files.test/thumb.jpg',
  fullPath: 'u1/p1-full.jpg',
  ...over,
});
const options = (o: PhotoOptions | null) => mocked.loadPhotoOptions.mockResolvedValue(new Map(o ? [['c1', o]] : []));
let alerts: jest.SpyInstance;
/** Android's switch calls its value `on`. */
const isOn = (testID: string) => {
  const { on, value } = screen.getByTestId(testID).props as { on?: boolean; value?: boolean };
  return on ?? value;
};
/** Presses a button of the last alert, as the player would. */
const press = async (label: string) => {
  const buttons = alerts.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  await act(async () => buttons.find((b) => b.text === label)!.onPress?.());
};

beforeEach(() => {
  jest.clearAllMocks();
  resetRefreshForTests();
  Platform.OS = 'android';
  mockAuth.session = { user: { id: 'u1' } };
  for (const k of Object.keys(mockFlags)) delete mockFlags[k];
  alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  options(all);
  mocked.addPhoto.mockResolvedValue('ok');
  mocked.setPhotoSharing.mockResolvedValue(undefined);
  mocked.deletePhoto.mockResolvedValue(undefined);
  mocked.reportPhoto.mockResolvedValue(undefined);
  mockPick.mockResolvedValue({ uri: 'file:///cache/a.jpg', width: 4000, height: 3000 });
  mockPrepare.mockResolvedValue({ uri: 'file:///cache/b.jpg', bytes: new Uint8Array(3), width: 1600, height: 1200 });
  mockPermission.get.mockResolvedValue({ granted: true, canAskAgain: true });
});

describe('adding a photo', () => {
  it('takes one of the court and sends it to friends only, unless the player says otherwise', async () => {
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    expect(mockPick).toHaveBeenCalledWith('court', 'camera');
    expect(await screen.findByTestId('add-photo-preview')).toBeOnTheScreen();
    expect(isOn('add-photo-friends')).toBe(true);
    expect(isOn('add-photo-gallery')).toBe(false);
    await fireEvent.press(screen.getByTestId('add-photo-send'));
    expect(mocked.addPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ checkinId: 'c1', kind: 'court', source: 'camera', shareFriends: true, gallery: false }),
      expect.anything(),
    );
    expect(await screen.findByTestId('add-photo-result')).toHaveTextContent('Friends see it two days after you play.');
    expect(track).toHaveBeenCalledWith('photo_added', { kind: 'court', source: 'camera', result: 'ok' });
    await fireEvent.press(screen.getByTestId('add-photo-done'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('takes one of the player, which is never offered to the gallery', async () => {
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-kind-me'));
    await fireEvent.press(screen.getByTestId('add-photo-camera'));
    expect(mockPick).toHaveBeenCalledWith('me', 'camera');
    await screen.findByTestId('add-photo-preview');
    expect(screen.queryByTestId('add-photo-gallery')).toBeNull();
    expect(screen.queryByText(/happy to be in it/)).toBeNull();
  });

  it('asks for people’s consent before the picture, and keeps library photos out of the gallery', async () => {
    await render(<AddPhotoScreen />);
    expect(await screen.findByText('Only include people who are happy to be in it.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('add-photo-library'));
    expect(mockPermission.get).not.toHaveBeenCalled();
    await screen.findByTestId('add-photo-preview');
    expect(screen.queryByTestId('add-photo-gallery')).toBeNull();
  });

  it('offers only the library once the camera window has closed', async () => {
    options({ ...all, camera: [], library: ['me'], gallery: false });
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-library'));
    expect(screen.queryByTestId('add-photo-camera')).toBeNull();
    expect(mockPick).toHaveBeenCalledWith('me', 'library');
  });

  it('explains the camera before the system asks, with nothing else to press', async () => {
    mockPermission.get.mockResolvedValue({ granted: false, canAskAgain: true });
    mockPermission.request.mockResolvedValue({ granted: true, canAskAgain: true });
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    expect(await screen.findByTestId('camera-primer')).toBeOnTheScreen();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(mockPermission.request).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('camera-primer-continue'));
    expect(mockPermission.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockPick).toHaveBeenCalledWith('court', 'camera'));
  });

  it('after a no, points to Settings and back to the library', async () => {
    mockPermission.get.mockResolvedValue({ granted: false, canAskAgain: false });
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    await fireEvent.press(await screen.findByTestId('camera-primer-settings'));
    expect(settings).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('camera-primer-back'));
    expect(screen.getByTestId('add-photo-library')).toBeOnTheScreen();
    expect(mockPermission.request).not.toHaveBeenCalled();
  });

  it('keeps the photo after a lost connection, and Try again carries on', async () => {
    mocked.addPhoto.mockRejectedValueOnce(new api.PhotoError('offline')).mockResolvedValueOnce('held_for_review');
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    await fireEvent.press(await screen.findByTestId('add-photo-send'));
    expect(await screen.findByTestId('add-photo-error')).toHaveTextContent(/Check your connection/);
    expect(track).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('add-photo-result')).toHaveTextContent(/^Only you can see this/);
    expect(mocked.addPhoto.mock.calls[0][1]).toBe(mocked.addPhoto.mock.calls[1][1]);
  });

  it('does not offer to try again what cannot work', async () => {
    mocked.addPhoto.mockRejectedValue(new api.PhotoError('window_closed'));
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    await fireEvent.press(await screen.findByTestId('add-photo-send'));
    await screen.findByTestId('add-photo-error');
    expect(screen.queryByTestId('add-photo-send')).toBeNull();
    expect(screen.getByTestId('add-photo-again')).toBeOnTheScreen();
  });

  it('backing out of the camera changes nothing', async () => {
    mockPick.mockResolvedValue(null);
    await render(<AddPhotoScreen />);
    await fireEvent.press(await screen.findByTestId('add-photo-camera'));
    expect(screen.getByTestId('add-photo-camera')).toBeOnTheScreen();
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('says so at a venue that forbids photos, and when nothing more fits', async () => {
    options({ ...all, venueForbids: true, camera: [], library: [], gallery: false });
    const first = await render(<AddPhotoScreen />);
    expect(await screen.findByTestId('add-photo-forbidden')).toBeOnTheScreen();
    await first.unmount();
    options(null);
    await render(<AddPhotoScreen />);
    expect(await screen.findByTestId('add-photo-closed')).toBeOnTheScreen();
  });
});

describe('the player’s own photos', () => {
  function Mine() {
    const photosFor = useMyPhotos([{ id: 'c1' }, { id: 'old', checkedInAt: new Date(Date.now() - 72 * 3600_000) }]);
    return <CheckinPhotos checkinId="c1" courtName="McCarren Park" data={photosFor('c1')} />;
  }

  it('offers a photo on a recent check-in only', async () => {
    mocked.loadMyPhotos.mockResolvedValue([]);
    await render(<Mine />);
    await fireEvent.press(await screen.findByText('Add a photo'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/photo/[checkinId]', params: { checkinId: 'c1' } });
    expect(mocked.loadPhotoOptions).toHaveBeenCalledWith(['c1']);
  });

  it('shows nothing when the server offers nothing (off, under 18, too late), or signed out, or switched off', async () => {
    mocked.loadMyPhotos.mockResolvedValue([]);
    options(null);
    const a = await render(<Mine />);
    await waitFor(() => expect(mocked.loadPhotoOptions).toHaveBeenCalled());
    expect(screen.queryByTestId('checkin-photos-c1')).toBeNull();
    await a.unmount();
    mocked.loadPhotoOptions.mockClear();
    options(all);
    mockFlags['hide-photos'] = true;
    const b = await render(<Mine />);
    expect(screen.queryByTestId('checkin-photos-c1')).toBeNull();
    await b.unmount();
    delete mockFlags['hide-photos'];
    mockAuth.session = null;
    await render(<Mine />);
    expect(screen.queryByTestId('checkin-photos-c1')).toBeNull();
    expect(mocked.loadPhotoOptions).not.toHaveBeenCalled();
  });

  it('says a venue forbids photos in place of the button', async () => {
    mocked.loadMyPhotos.mockResolvedValue([]);
    options({ ...all, venueForbids: true });
    await render(<Mine />);
    expect(await screen.findByText('This venue asks players not to take photos.')).toBeOnTheScreen();
    expect(screen.queryByText('Add a photo')).toBeNull();
  });

  it('opens a photo with its switches, and puts one back when the change fails', async () => {
    mocked.loadMyPhotos.mockResolvedValue([mine()]);
    mocked.setPhotoSharing.mockRejectedValueOnce(new api.PhotoError('not_gallery_eligible'));
    await render(<Mine />);
    await fireEvent.press(await screen.findByLabelText('Your photo of McCarren Park'));
    expect(await screen.findByTestId('photo-viewer-image')).toBeOnTheScreen();
    await fireEvent(screen.getByTestId('photo-share-gallery'), 'valueChange', true);
    expect(mocked.setPhotoSharing).toHaveBeenLastCalledWith('p1', { gallery: true });
    await waitFor(() => expect(isOn('photo-share-gallery')).toBe(false));
    expect(alerts).toHaveBeenLastCalledWith('Could not update', 'This photo can’t go in the court’s gallery.');
    await fireEvent(screen.getByTestId('photo-share-friends'), 'valueChange', false);
    expect(mocked.setPhotoSharing).toHaveBeenLastCalledWith('p1', { shareFriends: false });
    await waitFor(() => expect(screen.getByTestId('photo-viewer-caption')).toHaveTextContent('Only you can see it.'));
  });

  it('deletes after asking', async () => {
    mocked.loadMyPhotos.mockResolvedValue([mine()]);
    await render(<Mine />);
    await fireEvent.press(await screen.findByTestId('my-photo-p1'));
    await fireEvent.press(await screen.findByTestId('photo-delete'));
    expect(mocked.deletePhoto).not.toHaveBeenCalled();
    mocked.loadMyPhotos.mockResolvedValue([]);
    await press('Delete');
    expect(mocked.deletePhoto).toHaveBeenCalledWith('p1');
    await waitFor(() => expect(screen.queryByTestId('my-photo-p1')).toBeNull());
  });

  it('a photo we took down keeps only the reason and where to ask', async () => {
    mocked.loadMyPhotos.mockResolvedValue([mine({ state: 'removed', thumbUrl: null, fullPath: null })]);
    await render(<Mine />);
    await fireEvent.press(await screen.findByLabelText('Your photo of McCarren Park. Taken down'));
    expect(screen.getByTestId('photo-viewer-caption')).toHaveTextContent(/hello@playpaume.com/);
    expect(screen.queryByTestId('photo-delete')).toBeNull();
    expect(screen.queryByTestId('photo-share-friends')).toBeNull();
  });
});

describe('friends’ photos', () => {
  const day = { username: 'ben', playedOn: '2026-12-12', places: [{ courtId: 'k', name: 'McCarren Park' }], checkinIds: ['c9'] };
  const friendPhoto = { id: 'f1', checkinId: 'c9', kind: 'me' as const, width: 3, height: 4, thumbUrl: 't', fullPath: 'x' };
  const onBlocked = jest.fn();
  function Feed() {
    const photos = useFriendPhotos(day.checkinIds);
    return <FriendPhotos day={day} photos={photos.get('c9') ?? []} onBlocked={onBlocked} />;
  }

  it('opens with the day, and a report takes it off this phone at once', async () => {
    mocked.loadFriendPhotos.mockResolvedValue([friendPhoto]);
    await render(<Feed />);
    await fireEvent.press(await screen.findByLabelText('Photo of ben at McCarren Park'));
    expect(screen.getByTestId('photo-viewer-caption')).toHaveTextContent('ben played McCarren Park, Dec 12');
    await fireEvent.press(screen.getByTestId('photo-report'));
    await press('I’m in this photo, or it exposes someone');
    expect(mocked.reportPhoto).toHaveBeenCalledWith('f1', 'privacy');
    await waitFor(() => expect(screen.queryByTestId('friend-photo-f1')).toBeNull());
    expect(alerts).toHaveBeenLastCalledWith('Report sent', expect.stringMatching(/within 24 hours/));
  });

  it('keeps the photo when the report did not go through', async () => {
    mocked.loadFriendPhotos.mockResolvedValue([friendPhoto]);
    mocked.reportPhoto.mockRejectedValue(new Error('no'));
    await render(<Feed />);
    await fireEvent.press(await screen.findByTestId('friend-photo-f1'));
    await fireEvent.press(screen.getByTestId('photo-report'));
    await press('Spam or advertising');
    expect(alerts).toHaveBeenLastCalledWith('Report not sent', 'no');
    expect(screen.getByTestId('friend-photo-f1')).toBeTruthy();
  });

  it('blocks from the photo after asking', async () => {
    mocked.loadFriendPhotos.mockResolvedValue([friendPhoto]);
    await render(<Feed />);
    await fireEvent.press(await screen.findByTestId('friend-photo-f1'));
    await fireEvent.press(screen.getByTestId('photo-block'));
    expect(blockUser).not.toHaveBeenCalled();
    await press('Block');
    expect(blockUser).toHaveBeenCalledWith('ben');
    expect(onBlocked).toHaveBeenCalled();
  });
});

describe('the court gallery', () => {
  const g: GalleryPhoto = { id: 'g1', month: '2026-12-01', width: 4, height: 3, thumbUrl: 't', fullPath: 'k/g1' };
  function Court() {
    return <CourtGallery photos={useCourtGallery('k')} courtName="McCarren Park" />;
  }

  it('shows no name and no day, and can be reported', async () => {
    mocked.loadCourtGallery.mockResolvedValue([g]);
    await render(<Court />);
    await fireEvent.press(await screen.findByTestId('gallery-photo-g1'));
    expect(screen.getByTestId('photo-viewer-caption')).toHaveTextContent('A player, December 2026');
    expect(screen.queryByTestId('photo-block')).toBeNull();
    await fireEvent.press(screen.getByTestId('photo-report'));
    await press('Involves someone under 18');
    expect(mocked.reportPhoto).toHaveBeenCalledWith('g1', 'child_safety');
    await waitFor(() => expect(screen.queryByTestId('court-gallery')).toBeNull());
  });

  it('signed out, asks to sign in and gives the address', async () => {
    mockAuth.session = null;
    mocked.loadCourtGallery.mockResolvedValue([g]);
    await render(<Court />);
    await fireEvent.press(await screen.findByTestId('gallery-photo-g1'));
    expect(screen.getByText(/hello@playpaume.com/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('photo-report-sign-in'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/sign-in', params: { next: 'court' } });
  });

  it('hides when there are none, and when either switch is off', async () => {
    mocked.loadCourtGallery.mockResolvedValue([]);
    const a = await render(<Court />);
    await waitFor(() => expect(mocked.loadCourtGallery).toHaveBeenCalled());
    expect(screen.queryByTestId('court-gallery')).toBeNull();
    await a.unmount();
    mocked.loadCourtGallery.mockClear();
    for (const flag of ['hide-photo-gallery', 'hide-photos']) {
      mockFlags[flag] = true;
      const b = await render(<Court />);
      expect(mocked.loadCourtGallery).not.toHaveBeenCalled();
      await b.unmount();
      delete mockFlags[flag];
    }
  });
});
