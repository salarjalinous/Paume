import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import ModerationScreen from '@/app/moderation';
import { loadReports, modRpc } from '@/lib/moderation/api';
import {
  decidePhoto,
  loadModEvidence,
  photoAbout,
  photoActions,
  photoConfirm,
  photoScreenLine,
  photoWhy,
  type ModEvidence,
  type ModPhoto,
} from '@/lib/moderation/photos';

// The moderators' photo queue (docs/specs/photos.md section 7).

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
jest.mock('@/lib/moderation/api', () => ({
  ...jest.requireActual('@/lib/moderation/api'),
  loadReports: jest.fn(async () => []),
  modRpc: jest.fn(),
}));
const mockSign = jest.fn();
jest.mock('@/lib/photos/api', () => ({
  PHOTO_BUCKET: 'court-photos',
  signedUrls: (...a: unknown[]) => mockSign(...a),
}));

const photo = (over: Partial<ModPhoto> = {}): ModPhoto => ({
  photo_id: 'p1',
  queued_at: '2026-12-14T10:00:00Z',
  held: true,
  held_source: 'screen',
  held_reason: null,
  gallery_waiting: false,
  report_reasons: [],
  court_name: 'McCarren Park',
  played_on: '2026-12-14',
  kind: 'me',
  source: 'library',
  state: 'held',
  processed: true,
  deleted_by_owner: false,
  screen: {
    adult: 'POSSIBLE',
    racy: 'UNLIKELY',
    violence: 'VERY_UNLIKELY',
    face_count: 2,
  },
  bucket: 'court-photos',
  full_path: 'u/p1-full.jpg',
  username: 'bob',
  suspended: false,
  held_until: null,
  removed_before: 0,
  ...over,
});
const evidence = (over: Partial<ModEvidence> = {}): ModEvidence => ({
  photo_id: 'e1',
  court_name: 'McCarren Park',
  played_on: '2026-12-10',
  kind: 'court',
  source: 'camera',
  hold_reasons: ['held'],
  report_reasons: [],
  screen: null,
  keep_until: '2027-03-14T10:00:00Z',
  legal_hold_at: null,
  bucket: 'court-evidence',
  full_path: 'u/e1-full.jpg',
  ...over,
});
const rpc = modRpc as jest.Mock;
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const open = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ModerationScreen />
    </SafeAreaProvider>,
  );
let alerts: jest.SpyInstance;
const press = async (label: string) => {
  const buttons = alerts.mock.calls.at(-1)![2] as {
    text: string;
    onPress?: () => void;
  }[];
  await act(async () => buttons.find((b) => b.text === label)!.onPress?.());
};

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
  alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockSign.mockResolvedValue(new Map([['u/p1-full.jpg', 'https://files.test/p1']]));
  rpc.mockImplementation(async (fn: string) => (fn === 'mod_photos' ? [photo()] : null));
});

it('shows why a photo is waiting, and loads it only when asked', async () => {
  await open();
  await fireEvent.press(screen.getByTestId('moderation-view-photos'));
  expect(await screen.findByText('Held by the photo check')).toBeOnTheScreen();
  expect(screen.getByText('Automatic check: adult possible, 2 faces')).toBeOnTheScreen();
  expect(mockSign).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('mod-photo-show-p1'));
  expect(await screen.findByTestId('mod-photo-image-p1')).toBeOnTheScreen();
  expect(mockSign).toHaveBeenCalledWith('court-photos', ['u/p1-full.jpg']);
});

it('asks before every decision, then reloads', async () => {
  await open();
  await fireEvent.press(screen.getByTestId('moderation-view-photos'));
  await fireEvent.press(await screen.findByTestId('mod-photo-decide-p1'));
  await press('Take it down');
  expect(rpc).not.toHaveBeenCalledWith('mod_photo_decide', expect.anything());
  rpc.mockImplementation(async () => []);
  await press('Confirm');
  expect(rpc).toHaveBeenCalledWith('mod_photo_decide', {
    p_photo_id: 'p1',
    p_action: 'remove',
    p_note: null,
  });
  expect(await screen.findByText('Nothing waiting. Thank you.')).toBeOnTheScreen();
});

it('a photo report opens the photo queue, where the photo can be seen', async () => {
  (loadReports as jest.Mock).mockResolvedValue([
    {
      id: 'r1',
      created_at: '2026-12-14T10:00:00Z',
      status: 'open',
      target_kind: 'photo',
      target_id: 'p1',
      reason: 'privacy',
      details: null,
      reporter: 'amy',
      target_user: 'bob',
      target_suspended: false,
      preview: 'McCarren Park',
      removed: false,
      open_reports_on_target: 1,
    },
  ]);
  await open();
  await fireEvent.press(await screen.findByTestId('report-r1'));
  await waitFor(() => expect(screen.getByTestId('mod-photo-p1')).toBeOnTheScreen());
});

it('offers only decisions the server accepts', () => {
  expect(photoActions(photo())).toEqual(['release', 'remove', 'remove_and_suspend', 'remove_and_hold']);
  expect(photoActions(photo({ processed: false }))[0]).toBe('discard');
  expect(photoActions(photo({ processed: false }))).not.toContain('release');
  // Deleted by its owner before anyone looked: it can only be let go or kept as a removal.
  expect(photoActions(photo({ processed: false, state: 'removed', deleted_by_owner: true })).slice(0, 2)).toEqual([
    'release',
    'remove',
  ]);
  expect(photoActions(photo({ held: false, gallery_waiting: true, state: 'ready' })).slice(0, 2)).toEqual([
    'approve_gallery',
    'reject_gallery',
  ]);
  // A reported photo waits for the report before the gallery.
  expect(
    photoActions(
      photo({
        held: false,
        gallery_waiting: true,
        report_reasons: ['spam'],
        state: 'ready',
      }),
    )[0],
  ).toBe('release');
  expect(photoActions(photo({ suspended: true }))).not.toContain('remove_and_suspend');
  expect(photoActions(photo({ username: null }))).toEqual(['release', 'remove']);
});

it('says what a decision does before it happens', () => {
  expect(photoConfirm(photo({ removed_before: 1 }), 'remove')).toMatch(/bob is suspended/);
  expect(photoConfirm(photo(), 'remove_and_hold')).toMatch(/Do not save, copy or send/);
  expect(photoWhy(photo({ report_reasons: ['child_safety'] }))).toBe('Reported: involves someone under 18');
  expect(photoWhy(photo({ processed: false }))).toMatch(/never finished processing/);
  expect(photoScreenLine(photo({ screen: null }))).toBe('Not checked automatically');
  expect(photoAbout(photo({ removed_before: 1 }))).toBe(
    'bob at McCarren Park, played 2026-12-14, from the library, 1 taken down before',
  );
});

it('turns a refusal into something a moderator can act on', async () => {
  for (const [server, shown] of [
    ['not_processed', /Discard it instead/],
    ['file_changed', /Take it down instead/],
    ['already removed', /already decided/],
    ['cannot act on yourself', /another moderator/],
    ['boom', /Check your connection/],
  ] as const) {
    rpc.mockRejectedValueOnce(new Error(server));
    await expect(decidePhoto('p1', 'release')).rejects.toThrow(shown);
  }
});

it('shows photos kept from deleted accounts, undecided ones first, and lets a moderator decide', async () => {
  const rows = [
    evidence({ photo_id: 'e0', hold_reasons: ['removed'] }),
    evidence({ photo_id: 'e2', legal_hold_at: '2026-12-15T10:00:00Z' }),
    evidence(),
  ];
  rpc.mockImplementation(async (fn: string) => (fn === 'mod_photo_evidence' ? rows : fn === 'mod_photos' ? [] : null));
  expect((await loadModEvidence()).map((e) => e.photo_id)).toEqual(['e1', 'e0', 'e2']);
  mockSign.mockResolvedValue(new Map([['u/e1-full.jpg', 'https://files.test/e1']]));
  await open();
  await fireEvent.press(screen.getByTestId('moderation-view-photos'));
  expect(await screen.findByText('Held when the account was deleted')).toBeOnTheScreen();
  expect(screen.getAllByText('McCarren Park, played 2026-12-10, kept until 2027-03-14')).toHaveLength(3);
  await fireEvent.press(screen.getByTestId('mod-photo-show-e1'));
  expect(await screen.findByTestId('mod-photo-image-e1')).toBeOnTheScreen();
  expect(mockSign).toHaveBeenCalledWith('court-evidence', ['u/e1-full.jpg']);
  // A legal hold cannot be undone here.
  expect(screen.queryByTestId('mod-photo-decide-e2')).toBeNull();

  await fireEvent.press(screen.getByTestId('mod-photo-decide-e1'));
  await press('Child safety: keep it for a year');
  expect(alerts.mock.calls.at(-1)![1]).toMatch(/Do not save, copy or send/);
  await press('Confirm');
  expect(rpc).toHaveBeenCalledWith('mod_evidence_decide', {
    p_photo_id: 'e1',
    p_action: 'legal_hold',
    p_note: null,
  });
});
