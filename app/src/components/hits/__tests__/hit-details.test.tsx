import { fireEvent, render, screen } from '@testing-library/react-native';

import { HitDetails, hitPhase, reportableUsers, reportLabel } from '@/components/hits/hit-details';
import type { HitView } from '@/lib/hits/api';

jest.mock('expo-router', () => ({ Link: ({ children }: { children: unknown }) => children }));

const NOW = new Date('2026-12-16T15:00:00Z');
const base: HitView = {
  code: 'Xq7k2mWp9rTa',
  status: 'open',
  startsAt: new Date('2026-12-19T14:00:00Z'),
  durationMin: 90,
  spots: 2,
  spotsLeft: 1,
  level: '3.5',
  courtId: 'c1',
  courtName: 'McCarren Tennis Center',
  venueName: 'McCarren Park',
  borough: 'Brooklyn',
  hostUsername: 'salar',
  role: null,
  joinable: true,
  note: null,
  players: null,
};
const handlers = () => ({
  onAnswer: jest.fn(),
  onSignIn: jest.fn(),
  onShare: jest.fn(),
  onCalendar: jest.fn(),
  onCancel: jest.fn(),
  onDirections: jest.fn(),
  onReport: jest.fn(),
});

describe('hit link screen', () => {
  it('shows a signed-out visitor the preview and asks them to sign in', async () => {
    const h = handlers();
    await render(<HitDetails hit={base} signedIn={false} now={NOW} {...h} />);
    expect(screen.getByText('McCarren Park')).toBeTruthy();
    expect(screen.getByTestId('hit-court-row')).toHaveTextContent('McCarren Tennis Center');
    expect(screen.getByTestId('hit-when')).toHaveTextContent('Sat, Dec 19, 9:00 to 10:30 am');
    expect(screen.getByTestId('hit-facts')).toHaveTextContent('Hosted by salar. 3.5 (self-rated, NTRP scale). 1 spot left');
    expect(screen.queryByTestId('hit-in')).toBeNull();
    expect(screen.queryByTestId('hit-report')).toBeNull();
    await fireEvent.press(screen.getByTestId('hit-sign-in'));
    expect(h.onSignIn).toHaveBeenCalled();
    expect(screen.getByTestId('hit-privacy')).toHaveTextContent(/never appears on the court page/);
    expect(screen.getByTestId('hit-safety')).toHaveTextContent(
      'Anyone with this link sees when and where you will play. Send it only to people you know. Meet at the court, and report anyone who makes you feel unsafe.',
    );
  });

  it("lets a signed-in player say I'm in or Can't make it, without seeing who is in", async () => {
    const h = handlers();
    await render(<HitDetails hit={base} signedIn now={NOW} reportable={['salar']} {...h} />);
    expect(screen.queryByTestId('hit-players')).toBeNull();
    expect(screen.queryByTestId('hit-note')).toBeNull();
    await fireEvent.press(screen.getByTestId('hit-in'));
    expect(h.onAnswer).toHaveBeenLastCalledWith('in');
    await fireEvent.press(screen.getByTestId('hit-out'));
    expect(h.onAnswer).toHaveBeenLastCalledWith('out');
    await fireEvent.press(screen.getByTestId('hit-report'));
    expect(h.onReport).toHaveBeenCalled();
  });

  it('shows a player who is in the note, who is in, and Add to calendar', async () => {
    const h = handlers();
    const hit: HitView = {
      ...base,
      role: 'in',
      note: 'Bring balls',
      players: [
        { username: 'salar', host: true },
        { username: 'nadia', host: false },
      ],
    };
    await render(<HitDetails hit={hit} signedIn now={NOW} {...h} />);
    expect(screen.getByTestId('hit-answer')).toHaveTextContent("You're in.");
    expect(screen.getByTestId('hit-note')).toHaveTextContent('Bring balls');
    expect(screen.getByTestId('hit-player-salar')).toHaveTextContent(/salar\s+host/);
    expect(screen.getByTestId('hit-player-nadia')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('hit-calendar'));
    expect(h.onCalendar).toHaveBeenCalled();
    expect(screen.queryByTestId('hit-in')).toBeNull();
  });

  it('gives the host Share, Add to calendar and Cancel, and no report', async () => {
    const h = handlers();
    await render(<HitDetails hit={{ ...base, role: 'host', joinable: false, players: [] }} signedIn now={NOW} {...h} />);
    await fireEvent.press(screen.getByTestId('hit-share'));
    expect(h.onShare).toHaveBeenCalled();
    expect(screen.getByTestId('hit-safety')).toHaveTextContent(/Send it only to people you know/);
    await fireEvent.press(screen.getByTestId('hit-cancel'));
    expect(h.onCancel).toHaveBeenCalled();
    expect(screen.queryByTestId('hit-report')).toBeNull();
    expect(screen.queryByTestId('hit-in')).toBeNull();
  });

  it.each([
    ['cancelled', { status: 'cancelled' as const, spotsLeft: 0 }, 'The host cancelled this hit.'],
    ['full', { spotsLeft: 0 }, 'This hit is full.'],
    ['over', { startsAt: new Date('2026-12-16T12:00:00Z') }, 'This hit is over.'],
  ])('says when a hit is %s and offers no answer', async (_label, patch, line) => {
    await render(<HitDetails hit={{ ...base, ...patch }} signedIn now={NOW} {...handlers()} />);
    expect(screen.getByTestId('hit-phase')).toHaveTextContent(line);
    expect(screen.queryByTestId('hit-in')).toBeNull();
    expect(screen.queryByTestId('hit-sign-in')).toBeNull();
  });

  it('a full hit is still open to someone already in', () => {
    expect(hitPhase({ ...base, spotsLeft: 0, role: 'in' }, NOW)).toBe('open');
    expect(hitPhase({ ...base, spotsLeft: 0, role: 'host' }, NOW)).toBe('open');
    expect(hitPhase({ ...base, spotsLeft: 0, role: 'out' }, NOW)).toBe('full');
  });
});

describe('report or block from a hit (App Store 1.2)', () => {
  const players = [
    { username: 'salar', host: true },
    { username: 'nadia', host: false },
    { username: 'omar', host: false },
  ];

  it('anyone signed in who is not in can report only the host', () => {
    expect(reportableUsers({ ...base, role: null }, 'kim')).toEqual(['salar']);
    expect(reportableUsers({ ...base, role: 'out' }, 'kim')).toEqual(['salar']);
  });

  it('players who are in can report the host and the others in, never themselves', () => {
    expect(reportableUsers({ ...base, role: 'in', players }, 'nadia')).toEqual(['salar', 'omar']);
  });

  it('the host can report the players who joined', () => {
    expect(reportableUsers({ ...base, role: 'host', players }, 'salar')).toEqual(['nadia', 'omar']);
    expect(reportableUsers({ ...base, role: 'host', players: [players[0]] }, 'salar')).toEqual([]);
  });

  it('names the person when there is one, otherwise offers a choice', () => {
    expect(reportLabel(['salar'])).toBe('Report or block salar');
    expect(reportLabel(['salar', 'omar'])).toBe('Report or block a player');
  });

  it('shows the button to the host once someone joined', async () => {
    const h = handlers();
    await render(
      <HitDetails hit={{ ...base, role: 'host', joinable: false, players }} signedIn now={NOW} reportable={['nadia', 'omar']} {...h} />,
    );
    await fireEvent.press(screen.getByTestId('hit-report'));
    expect(h.onReport).toHaveBeenCalled();
  });
});

describe('host removes a player (counsel review 2026-12-16)', () => {
  const withPlayers: HitView = {
    ...base,
    role: 'host',
    note: 'Bring balls',
    players: [
      { username: 'salar', host: true },
      { username: 'ben', host: false },
    ],
  };

  it('offers Remove beside each player, never beside the host', async () => {
    const onRemove = jest.fn();
    await render(<HitDetails hit={withPlayers} signedIn now={NOW} {...handlers()} onRemove={onRemove} />);
    expect(screen.queryByTestId('hit-remove-salar')).toBeNull();
    expect(screen.getByLabelText('Remove ben from this hit')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('hit-remove-ben'));
    expect(onRemove).toHaveBeenCalledWith('ben');
  });

  it('shows no Remove to players who are in, or once the hit is over', async () => {
    const onRemove = jest.fn();
    const asPlayer = { ...withPlayers, role: 'in' as const, players: [...withPlayers.players!, { username: 'cat', host: false }] };
    await render(<HitDetails hit={asPlayer} signedIn now={NOW} {...handlers()} onRemove={onRemove} />);
    expect(screen.queryByTestId('hit-remove-ben')).toBeNull();
    await render(
      <HitDetails hit={withPlayers} signedIn now={new Date('2026-12-20T15:00:00Z')} {...handlers()} onRemove={onRemove} />,
    );
    expect(screen.queryByTestId('hit-remove-ben')).toBeNull();
  });
});
