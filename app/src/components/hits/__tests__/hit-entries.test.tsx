import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { PlanHitEntry } from '@/components/hits/plan-hit-entry';
import { PlayedWithNote } from '@/components/hits/played-with-note';
import { myHitDetail, UpcomingHits } from '@/components/hits/upcoming-hits';
import type { MyHit } from '@/lib/hits/api';

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: (...a: unknown[]) => mockPush(...a) },
    Link: ({ children }: { children: unknown }) => children,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

describe('Plan a hit entry', () => {
  it('opens the planner for the court, or with a court picker from Home', async () => {
    await render(<PlanHitEntry courtId="c1" />);
    await fireEvent.press(screen.getByTestId('plan-hit-entry-button'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/hit/plan', params: { courtId: 'c1' } });
    await render(<PlanHitEntry hint={null} testID="home-plan-hit" />);
    await fireEvent.press(screen.getByTestId('home-plan-hit-button'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/hit/plan', params: {} });
  });
});

describe('Played with', () => {
  it('names the other players after a hit', async () => {
    const load = jest.fn().mockResolvedValue(['nadia', 'sam']);
    await render(<PlayedWithNote checkinId="ck1" load={load} />);
    await waitFor(() => expect(screen.getByTestId('checkin-played-with')).toHaveTextContent('Played with nadia and sam'));
    expect(load).toHaveBeenCalledWith('ck1');
  });

  it('shows nothing without a hit, an id or an answer', async () => {
    const load = jest.fn().mockResolvedValue([]);
    await render(<PlayedWithNote checkinId="ck1" load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByTestId('checkin-played-with')).toBeNull();
    const never = jest.fn();
    await render(<PlayedWithNote checkinId={null} load={never} />);
    expect(never).not.toHaveBeenCalled();
  });
});

describe('Stadium upcoming hits', () => {
  const hit: MyHit = {
    code: 'Xq7k2mWp9rTa',
    status: 'open',
    startsAt: new Date('2026-12-19T14:00:00Z'),
    durationMin: 90,
    courtId: 'c1',
    courtName: 'McCarren Tennis Center',
    venueName: 'McCarren Park',
    role: 'host',
    spots: 2,
    playersIn: 1,
  };

  it('lists hits you host or are in', async () => {
    await render(<UpcomingHits signedIn load={async () => [hit]} />);
    await waitFor(() => expect(screen.getByTestId('profile-hits')).toBeTruthy());
    expect(screen.getByText('McCarren Park')).toBeTruthy();
    expect(screen.getByText('Sat, Dec 19, 9:00 to 10:30 am')).toBeTruthy();
    expect(screen.getByTestId('profile-hit-Xq7k2mWp9rTa-detail')).toHaveTextContent("You're hosting, 1 of 2 in");
  });

  it('shows nothing signed out or with no hits', async () => {
    const load = jest.fn().mockResolvedValue([hit]);
    await render(<UpcomingHits signedIn={false} load={load} />);
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByTestId('profile-hits')).toBeNull();
  });

  it('describes each answer', () => {
    expect(myHitDetail({ ...hit, role: 'in' })).toBe("You're in");
    expect(myHitDetail({ ...hit, status: 'cancelled', role: 'in' })).toBe('Cancelled by the host');
    expect(myHitDetail({ ...hit, status: 'cancelled' })).toBe('You cancelled it');
  });
});
