/**
 * What a teen (13 to 17) sees (founder decision 2026-12-17): no Friends tab, no Plan a hit, no
 * friend picker in the hit log, no tip box, and no streak, friend or hit notification switches.
 * The server refuses each of these on its own (supabase/tests/age_13_plus_test.sql).
 */
import { act, render, screen } from '@testing-library/react-native';

import AppTabs from '@/components/app-tabs';
import { CourtReports } from '@/components/court/court-reports';
import { HitLogForm } from '@/components/hitlog/hit-log-form';
import { PlanHitEntry } from '@/components/hits/plan-hit-entry';
import { noteAgeBand, resetAgeBandForTests } from '@/lib/age/band';
import { parseCourtReports, type CourtReports as Reports } from '@/lib/courts/reports';
import { EMPTY_DRAFT } from '@/lib/hitlog/hitlog';
import { ADULT_ONLY_KINDS, kindGroupsFor, KIND_GROUPS } from '@/lib/notifications/kinds';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-router/native-tabs', () => {
  const { createElement: h, Fragment } = jest.requireActual('react');
  const { Text: T } = jest.requireActual('react-native');
  const trigger = (p: { name: string; hidden?: boolean; children: unknown }) =>
    h(T, { testID: `tab-${p.name}` }, p.hidden ? 'hidden' : 'shown', p.children);
  trigger.Label = function Label(p: { children: unknown }) {
    return h(T, null, p.children);
  };
  trigger.Icon = function Icon() {
    return null;
  };
  const tabs = function Tabs(p: { children: unknown }) {
    return h(Fragment, null, p.children);
  };
  tabs.Trigger = trigger;
  return { NativeTabs: tabs };
});
const auth: { session: unknown } = { session: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

beforeEach(() => {
  resetAgeBandForTests();
  auth.session = { user: { id: 'u1' } };
});

async function as(band: '13_17' | '18_plus' | null) {
  if (band) await act(async () => noteAgeBand('u1', band));
}

describe('Friends tab', () => {
  it('is hidden for a teen', async () => {
    await render(<AppTabs />);
    expect(screen.getByTestId('tab-social')).toHaveTextContent(/^shown/);
    await as('13_17');
    expect(screen.getByTestId('tab-social')).toHaveTextContent(/^hidden/);
    expect(screen.getByTestId('tab-home')).toHaveTextContent(/^shown/);
    expect(screen.getByTestId('tab-profile')).toHaveTextContent(/^shown/);
  });

  it('stays for an adult', async () => {
    await as('18_plus');
    await render(<AppTabs />);
    expect(screen.getByTestId('tab-social')).toHaveTextContent(/^shown/);
  });
});

describe('Plan a hit', () => {
  it('is not offered to a teen', async () => {
    await as('13_17');
    await render(<PlanHitEntry courtId="c1" />);
    expect(screen.queryByTestId('plan-hit-entry')).toBeNull();
  });

  it('is offered signed out and to an adult', async () => {
    auth.session = null;
    const view = await render(<PlanHitEntry courtId="c1" />);
    expect(screen.getByTestId('plan-hit-entry')).toBeTruthy();
    await view.unmount();
    auth.session = { user: { id: 'u1' } };
    await as('18_plus');
    await render(<PlanHitEntry courtId="c1" />);
    expect(screen.getByTestId('plan-hit-entry')).toBeTruthy();
  });
});

describe('Hit log', () => {
  const props = { title: 'Hit log', courtLine: 'Sutton East, Dec 14', initial: EMPTY_DRAFT, onSubmit: jest.fn() };

  it('has no friend picker for a teen; first names still work', async () => {
    await render(<HitLogForm {...props} friends={['ann']} friendsAllowed={false} />);
    expect(screen.queryByTestId('hit-log-friend-ann')).toBeNull();
    expect(screen.queryByTestId('hit-log-no-friends')).toBeNull();
    expect(screen.getByTestId('hit-log-partners')).toBeTruthy();
  });

  it('lists friends who follow back for an adult', async () => {
    await render(<HitLogForm {...props} friends={['ann']} />);
    expect(screen.getByTestId('hit-log-friend-ann')).toBeTruthy();
  });
});

describe('Court tips', () => {
  const reports = (): Reports =>
    parseCourtReports({
      court_id: 'c1',
      clay: false,
      paid: false,
      tips: [],
      conditions: [],
      prices: [],
      mine: {
        social: false,
        condition_checkin_id: 'k1',
        tip_checkin_id: 'k1',
        price_checkin_id: null,
        tip: null,
        conditions: {},
      },
    })!;

  it('tells a teen tips are for 18 and over, with no box to write one', async () => {
    await as('13_17');
    await render(<CourtReports reports={reports()} onChanged={jest.fn()} />);
    expect(screen.getByTestId('court-tip-gate-minor')).toHaveTextContent(/18 and over/);
    expect(screen.queryByTestId('court-tip-compose')).toBeNull();
    expect(screen.queryByTestId('court-tip-gate')).toBeNull();
  });
});

describe('Notification settings', () => {
  it('drop the streak, friend and hit switches below 18; court switches stay', () => {
    const kinds = kindGroupsFor(false).flatMap((g) => g.kinds.map((k) => k.kind));
    for (const k of ADULT_ONLY_KINDS) expect(kinds).not.toContain(k);
    expect(kinds).toEqual(expect.arrayContaining(['court_alert', 'rate_nudge', 'permit_reminder', 'weekly_open']));
    expect(kindGroupsFor(false).map((g) => g.title)).not.toContain('Friends');
    expect(kindGroupsFor(true)).toBe(KIND_GROUPS);
  });
});
