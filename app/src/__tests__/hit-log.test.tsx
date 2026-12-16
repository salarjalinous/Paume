import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Alert, Text } from 'react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CheckinsScreen from '@/app/checkins';
import HitLogScreen from '@/app/hit-log/[checkinId]';
import PassportScreen from '@/app/passport';
import YearScreen from '@/app/year';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import { resetRefreshForTests } from '@/lib/data/refresh';
import type { HitLogRow } from '@/lib/hitlog/hitlog';

// Hit log, partner and doubles counts, year in review and the Court Passport
// (docs/specs/hit-log.md): the private form and its server calls, the check-ins list line,
// Stadium's figures and links, the year card's sharing rules, and passport stamps.

const mockDb = {
  logs: [] as HitLogRow[],
  connections: [] as { username: string; kind: string; since: string }[],
  places: [] as { borough: string; places: number }[],
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  deletes: [] as unknown[][],
  saveError: null as null | { message: string },
};
const mockRecord: { checkins: MyCheckin[] } = { checkins: [] };

// Stadium's "Rank later" list keeps set-aside courts on the phone (lib/ranking/set-aside.ts).
jest.mock('@/lib/ranking/set-aside', () => ({ loadSetAside: async () => [], setAsideForLater: async () => {} }));

jest.mock('@/lib/supabase', () => {
  const client = {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let del = false;
      for (const m of ['select', 'in', 'order', 'limit']) q[m] = () => q;
      q.delete = () => ((del = true), q);
      q.eq = (col: string, val: unknown) => {
        if (del && table === 'hit_logs') mockDb.deletes.push([col, val]);
        return q;
      };
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      mockDb.rpcs.push({ name, args });
      if (name === 'my_hit_logs') return { data: mockDb.logs, error: null };
      if (name === 'my_connections') return { data: mockDb.connections, error: null };
      if (name === 'passport_places') return { data: mockDb.places, error: null };
      if (name === 'save_hit_log') return mockDb.saveError ? { data: null, error: mockDb.saveError } : { data: args.p_checkin_id, error: null };
      return { data: [], error: null };
    },
  };
  return { getSupabase: () => client };
});

const auth: { session: unknown; profile: unknown } = { session: null, profile: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: auth.profile, reload: () => {} }) }));
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord => ({ mode: 'mine', checkins: mockRecord.checkins, points: 0, error: null }),
}));
jest.mock('@/lib/ranking/store', () => ({ loadRanking: async () => [], saveRanking: async () => {} }));
const mockShare = jest.fn(async (_ref: unknown, _title?: string) => 'shared');
jest.mock('@/lib/share/stamp', () => ({
  ...jest.requireActual('@/lib/share/stamp'),
  shareStampImage: (ref: unknown, title?: string) => mockShare(ref, title),
}));

const checkin = (id: string, over: Partial<MyCheckin> = {}): MyCheckin => ({
  id,
  courtId: `court-${id}`,
  courtName: `Court ${id}`,
  venueId: null,
  venueName: null,
  surfaces: ['hard'],
  borough: 'Brooklyn',
  indoor: false,
  lit: false,
  access: 'public',
  seasonOpenMd: null,
  seasonCloseMd: null,
  reasons: [],
  playedOn: '2026-12-10',
  checkedInAt: new Date('2026-12-10T15:00:00Z'),
  status: 'verified',
  hidden: false,
  ...over,
});

const logRow = (checkinId: string, over: Partial<HitLogRow> = {}): HitLogRow => ({
  checkin_id: checkinId,
  format: null,
  score: null,
  notes: null,
  partner_names: [],
  partners: [],
  ...over,
});

function SignIn() {
  return createElement(Text, { testID: 'sign-in-screen' }, 'sign in');
}

async function open(path: string) {
  await renderRouter(
    {
      profile: ProfileScreen,
      checkins: CheckinsScreen,
      'hit-log/[checkinId]': HitLogScreen,
      year: YearScreen,
      passport: PassportScreen,
      'sign-in': SignIn,
      'court/[id]': () => null,
      checkin: () => null,
    },
    { initialUrl: path },
  );
  await flush();
}

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

const saves = () => mockDb.rpcs.filter((r) => r.name === 'save_hit_log').map((r) => r.args);

beforeEach(() => {
  resetRefreshForTests();
  mockDb.logs = [];
  mockDb.connections = [
    { username: 'ana_q', kind: 'following', since: '' },
    { username: 'ana_q', kind: 'follower', since: '' },
    { username: 'ben', kind: 'following', since: '' },
  ];
  mockDb.places = [];
  mockDb.rpcs = [];
  mockDb.deletes = [];
  mockDb.saveError = null;
  mockRecord.checkins = [checkin('k1', { courtName: 'Sutton East' })];
  auth.session = { user: { id: 'u1' } };
  auth.profile = { id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' };
  mockShare.mockClear();
});

describe('hit log form', () => {
  it('saves doubles with a friend who follows back and a typed first name, then closes', async () => {
    await open('/checkins');
    await fireEvent.press(screen.getByTestId('checkin-hit-log-k1'));
    await flush();
    expect(screen.getByTestId('hit-log-court')).toHaveTextContent('Sutton East, Dec 10');
    // Only mutual friends are offered: ben does not follow back.
    expect(screen.getByTestId('hit-log-friend-ana_q')).toBeTruthy();
    expect(screen.queryByTestId('hit-log-friend-ben')).toBeNull();
    expect(screen.getByTestId('hit-log-explain')).toHaveTextContent(/Only you see your hit log\. Friends you add are never told/);

    await fireEvent.press(screen.getByTestId('hit-log-format-choice-doubles'));
    await fireEvent.press(screen.getByTestId('hit-log-friend-ana_q'));
    expect(screen.getByTestId('hit-log-friend-ana_q').props.accessibilityState).toEqual({ checked: true });
    await fireEvent.changeText(screen.getByTestId('hit-log-name-input'), 'Sam');
    await fireEvent.press(screen.getByTestId('hit-log-name-add'));
    await fireEvent.changeText(screen.getByTestId('hit-log-score-input'), '6-4, 6-3');
    await fireEvent.changeText(screen.getByTestId('hit-log-notes-input'), 'Wind off the river');
    mockDb.logs = [logRow('k1', { format: 'doubles', partners: ['ana_q'], partner_names: ['Sam'], score: '6-4, 6-3' })];
    await fireEvent.press(screen.getByTestId('hit-log-save'));
    await flush();

    expect(saves()).toEqual([
      {
        p_checkin_id: 'k1',
        p_format: 'doubles',
        p_score: '6-4, 6-3',
        p_notes: 'Wind off the river',
        p_partners: ['ana_q'],
        p_names: ['Sam'],
      },
    ]);
    // Back on the list, which shows the line and offers to edit.
    expect(await screen.findByTestId('checkin-log-line-k1')).toHaveTextContent('Doubles with ana_q and Sam. 6-4, 6-3');
    expect(screen.getByTestId('checkin-hit-log-k1')).toHaveTextContent('Edit hit log');
  });

  it('refuses a second partner in singles before anything is sent', async () => {
    await open('/hit-log/k1');
    await fireEvent.press(screen.getByTestId('hit-log-format-choice-singles'));
    await fireEvent.press(screen.getByTestId('hit-log-friend-ana_q'));
    await fireEvent.changeText(screen.getByTestId('hit-log-name-input'), 'Sam');
    await fireEvent.press(screen.getByTestId('hit-log-name-add'));
    expect(screen.getByTestId('hit-log-problem')).toHaveTextContent('Singles has one partner.');
    await fireEvent.changeText(screen.getByTestId('hit-log-name-input'), 'R2D2');
    await fireEvent.press(screen.getByTestId('hit-log-name-add'));
    expect(screen.getByTestId('hit-log-problem')).toHaveTextContent(/first name/);
    expect(saves()).toEqual([]);
  });

  it('shows the server refusal in words', async () => {
    mockDb.saveError = { message: 'partners must be friends who follow you back' };
    await open('/hit-log/k1');
    await fireEvent.press(screen.getByTestId('hit-log-friend-ana_q'));
    await fireEvent.press(screen.getByTestId('hit-log-save'));
    await flush();
    expect(screen.getByTestId('hit-log-error')).toHaveTextContent('Only friends who follow you back can be tagged.');
  });

  it('edits a saved log and removes it after a confirm', async () => {
    mockDb.logs = [logRow('k1', { format: 'singles', partner_names: ['Lee'], score: '7-5' })];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Remove')?.onPress?.();
    });
    try {
      await open('/hit-log/k1');
      expect(screen.getByText('Hit log')).toBeTruthy();
      expect(screen.getByTestId('hit-log-score-input').props.value).toBe('7-5');
      expect(screen.getByTestId('hit-log-format-choice-singles').props.accessibilityState).toEqual({ checked: true });
      await fireEvent.press(screen.getByTestId('hit-log-remove'));
      await flush();
      expect(mockDb.deletes).toEqual([['checkin_id', 'k1']]);
      expect(saves()).toEqual([]);
    } finally {
      alert.mockRestore();
    }
  });

  it('has nothing for a check-in that is not yours', async () => {
    await open('/hit-log/someone-else');
    expect(screen.getByTestId('hit-log-missing')).toBeTruthy();
  });

  it('offers no hit log on a rejected check-in', async () => {
    mockRecord.checkins = [checkin('k1'), checkin('r1', { status: 'rejected' })];
    await open('/checkins');
    expect(screen.getByTestId('checkin-hit-log-k1')).toHaveTextContent('Add hit log');
    expect(screen.queryByTestId('checkin-hit-log-r1')).toBeNull();
  });
});

describe('Stadium', () => {
  it('shows played with and doubles, the passport and the year, from private data only', async () => {
    mockRecord.checkins = [checkin('k1'), checkin('k2', { courtId: 'court-k2', borough: 'Queens' }), checkin('p', { status: 'pending' })];
    mockDb.logs = [
      logRow('k1', { format: 'doubles', partners: ['ana_q', 'ben'], partner_names: ['Sam'] }),
      logRow('k2', { format: 'singles', partners: ['ana_q'] }),
      logRow('p', { format: 'doubles', partners: ['cy'] }),
    ];
    await open('/profile');
    expect(screen.getByTestId('profile-partners')).toHaveTextContent('Played with 2 friends, 1 doubles');
    expect(screen.getByTestId('profile-passport')).toHaveTextContent(/2 stamps in 2 boroughs/);
    await fireEvent.press(screen.getByTestId('profile-year'));
    await flush();
    expect(screen.getByTestId('year-screen')).toBeTruthy();
  });

  it('hides the partner line when there is nothing to count', async () => {
    await open('/profile');
    expect(screen.queryByTestId('profile-partners')).toBeNull();
  });
});

describe('year in review', () => {
  it('names a public most played court on the card only when asked, and shares', async () => {
    mockRecord.checkins = [
      checkin('a', { courtName: 'Astoria Park', courtId: 'c1', playedOn: '2026-03-02', access: 'permit' }),
      checkin('b', { courtName: 'Astoria Park', courtId: 'c1', playedOn: '2026-03-09', access: 'permit' }),
      checkin('c', { courtName: 'Sutton East', courtId: 'c2', playedOn: '2025-12-01' }),
    ];
    await open('/year?year=2026');
    expect(screen.getByTestId('year-card')).toHaveTextContent(/2026/);
    expect(screen.getByTestId('year-card')).toHaveTextContent(/salar, lusi hic/);
    expect(screen.getByTestId('year-card')).toHaveTextContent(/1 court/);
    expect(screen.getByTestId('year-card')).toHaveTextContent(/2 weeks/);
    expect(screen.getByTestId('year-most-played')).toHaveTextContent('Most played: Astoria Park, 2 days');
    expect(screen.queryByTestId('year-card-court')).toBeNull();
    // Said beside the switch, before the player turns it on (counsel review 2026-12-16).
    expect(screen.getByTestId('year-court-warning')).toHaveTextContent('This shows where you play most.');
    await fireEvent.press(screen.getByTestId('year-toggle-court'));
    expect(screen.getByTestId('year-card-court')).toHaveTextContent(/Astoria Park/);
    // Never a time or a date on the card.
    expect(screen.getByTestId('year-card')).not.toHaveTextContent(/2026-03|Mar|:\d\d/);
    await fireEvent.press(screen.getByTestId('year-share'));
    await flush();
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockShare.mock.calls[0][1]).toBe('Share your 2026');
    // The other year is a tap away.
    expect(screen.getByTestId('year-pick-2025')).toBeTruthy();
  });

  it('never offers a members club for the card', async () => {
    mockRecord.checkins = [checkin('a', { courtName: 'The Club', access: 'members', playedOn: '2026-05-05' })];
    await open('/year?year=2026');
    expect(screen.queryByTestId('year-toggle-court')).toBeNull();
    expect(screen.queryByTestId('year-court-warning')).toBeNull();
    expect(screen.getByTestId('year-court-private')).toHaveTextContent(/never go on the card/);
    expect(screen.getByTestId('year-card')).not.toHaveTextContent(/The Club/);
  });

  it('says what fills it before the first check-in', async () => {
    mockRecord.checkins = [checkin('p', { status: 'pending' })];
    await open('/year');
    expect(screen.getByTestId('year-empty')).toBeTruthy();
  });
});

describe('court passport', () => {
  it('shows a page per borough with fair stamps and the size of each page', async () => {
    mockDb.places = [
      { borough: 'Brooklyn', places: 41 },
      { borough: 'Queens', places: 30 },
    ];
    mockRecord.checkins = [
      checkin('a', { courtName: 'McCarren Park', courtId: 'c1', playedOn: '2026-06-01' }),
      checkin('b', { courtName: 'Club', courtId: 'c2', access: 'members', borough: 'Queens' }),
      checkin('c', { courtName: 'Closed day', courtId: 'c3', borough: 'Queens', reasons: ['court_not_scoring'] }),
    ];
    await open('/passport');
    expect(screen.getByTestId('passport-summary')).toHaveTextContent('1 stamp in 1 borough');
    expect(screen.getByTestId('passport-count-Brooklyn')).toHaveTextContent('1 of 41 places');
    expect(screen.getByTestId('passport-count-Queens')).toHaveTextContent('0 of 30 places');
    expect(screen.getByTestId('passport-stamp-court:c1')).toHaveProp('accessibilityLabel', 'McCarren Park, first played 1 Jun 2026');
    expect(screen.getByTestId('passport-rules')).toHaveTextContent(/Members clubs and schools do not/);
  });
});
