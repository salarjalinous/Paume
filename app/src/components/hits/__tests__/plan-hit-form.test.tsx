import { fireEvent, render, screen } from '@testing-library/react-native';

import { PlanHitForm } from '@/components/hits/plan-hit-form';
import type { PlanCourtFacts } from '@/lib/hits/planner';

jest.mock('expo-router', () => ({ Link: ({ children }: { children: unknown }) => children }));

// Wednesday Dec 16, 2026, 10:00 am in New York.
const NOW = new Date('2026-12-16T15:00:00Z');
const parks: PlanCourtFacts = { status: 'open', seasonOpenMd: 407, seasonCloseMd: 1118, hours: null };
const bubble: PlanCourtFacts = {
  status: 'open',
  seasonOpenMd: null,
  seasonCloseMd: null,
  hours: { thu: [['06:00', '23:00']], fri: [['07:15', '09:00']] },
};

describe('planner', () => {
  it('plans tomorrow at 9:00 for 90 minutes with one player by default', async () => {
    const onSubmit = jest.fn();
    await render(<PlanHitForm courtName="McCarren Park" facts={bubble} now={NOW} onSubmit={onSubmit} />);
    // Nothing is sent before a time is picked.
    await fireEvent.press(screen.getByTestId('plan-submit'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId('plan-summary')).toHaveTextContent('Pick a start time.');

    await fireEvent.press(screen.getByTestId('plan-day-2026-12-17'));
    await fireEvent.press(screen.getByTestId('plan-time-540'));
    expect(screen.getByTestId('plan-summary')).toHaveTextContent('Thu, Dec 17, 9:00 to 10:30 am');
    await fireEvent.press(screen.getByTestId('plan-submit'));
    expect(onSubmit).toHaveBeenCalledWith({
      startsAt: new Date('2026-12-17T14:00:00Z'),
      durationMin: 90,
      spots: 1,
      level: null,
      note: null,
    });
  });

  it('labels levels as self-rated on the NTRP scale, not USTA, and says who sees the link', async () => {
    await render(<PlanHitForm courtName="McCarren Park" facts={null} now={NOW} onSubmit={jest.fn()} />);
    expect(screen.getByTestId('plan-level-3.5')).toHaveTextContent('3.5 (self-rated, NTRP scale)');
    expect(screen.getByTestId('plan-level-note')).toHaveTextContent('Not a USTA rating.');
    expect(screen.getAllByText('Not a USTA rating.')).toHaveLength(1);
    expect(screen.getByTestId('plan-safety')).toHaveTextContent(
      'Anyone with this link sees when and where you will play. Send it only to people you know. Meet at the court, and report anyone who makes you feel unsafe.',
    );
  });

  it('sends the level, players, length and a trimmed note', async () => {
    const onSubmit = jest.fn();
    await render(<PlanHitForm courtName="McCarren Park" facts={null} now={NOW} onSubmit={onSubmit} />);
    await fireEvent.press(screen.getByTestId('plan-time-1080'));
    await fireEvent.press(screen.getByTestId('plan-duration-choice-120'));
    await fireEvent.press(screen.getByTestId('plan-spots-choice-3'));
    await fireEvent.press(screen.getByTestId('plan-level-4.0'));
    await fireEvent.changeText(screen.getByTestId('plan-note-input'), '  Court 4, bring balls ');
    await fireEvent.press(screen.getByTestId('plan-submit'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ durationMin: 120, spots: 3, level: '4.0', note: 'Court 4, bring balls' }),
    );
  });

  it('offers only times inside the hours, and says when there are none', async () => {
    await render(<PlanHitForm courtName="Bubble" facts={bubble} now={NOW} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('plan-day-2026-12-18'));
    expect(screen.getByTestId('plan-time-450')).toBeTruthy();
    expect(screen.getByTestId('plan-time-480')).toBeTruthy();
    expect(screen.queryByTestId('plan-time-510')).toBeNull();
    await fireEvent.press(screen.getByTestId('plan-time-480'));
    await fireEvent.press(screen.getByTestId('plan-duration-choice-90'));
    expect(screen.getByTestId('plan-late-warning')).toHaveTextContent('The venue closes at 9:00 am.');
    await fireEvent.press(screen.getByTestId('plan-day-2026-12-19'));
    expect(screen.getByTestId('plan-no-times')).toHaveTextContent('No listed hours that day.');
    expect(screen.getByTestId('plan-day-warning')).toHaveTextContent(/no hours that day/);
  });

  it('warns, without blocking, when an outdoor court is out of season', async () => {
    const onSubmit = jest.fn();
    await render(<PlanHitForm courtName="McCarren Park" facts={parks} now={NOW} onSubmit={onSubmit} />);
    expect(screen.getByTestId('plan-day-warning')).toHaveTextContent(/^Out of season that day \(reopens Apr 7\)\./);
    expect(screen.getByText(/Opening hours not confirmed/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('plan-time-660'));
    await fireEvent.press(screen.getByTestId('plan-submit'));
    expect(onSubmit).toHaveBeenCalled();
  });

  it('keeps the note to 140 characters', async () => {
    await render(<PlanHitForm courtName="Bubble" facts={null} now={NOW} onSubmit={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId('plan-note-input'), 'x'.repeat(200));
    expect(screen.getByTestId('plan-note-input').props.value).toHaveLength(140);
    expect(screen.getByText(/0 characters left/)).toBeTruthy();
  });
});
