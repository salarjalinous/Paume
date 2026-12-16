import { fireEvent, render, screen } from '@testing-library/react-native';

import { YourRating } from '@/components/court/your-rating';
import { toCourtSummary } from '@/lib/courts/summary-api';
import { EMPTY_MY_RATING, toMyCourtRating, toRatingProfile } from '@/lib/ratings/api';

jest.mock('@/global.css', () => ({}));

const NOW = new Date('2026-12-16T15:00:00-05:00');

describe('Your rating on the court page', () => {
  it('shows the player their own meters, privately, with Rate and Rank entries', async () => {
    const onRate = jest.fn();
    const onRank = jest.fn();
    await render(
      <YourRating
        mine={toMyCourtRating({
          rating: { court_id: 'c1', meters: { surface: 4, wait: 'under_15', amenities: { water: true } }, rated_on: '2026-12-14' },
          rate: { checkin_id: 'ck9', court_id: 'c2', checked_in_at: '2026-12-16T10:00:00Z' },
          rank_court_id: 'c1',
        })}
        onRate={onRate}
        onRank={onRank}
        now={NOW}
      />,
    );
    expect(screen.getByTestId('your-rating-surface')).toHaveTextContent('Surface4 of 5');
    expect(screen.getByTestId('your-rating-wait')).toHaveTextContent('WaitUnder 15 min');
    expect(screen.getByTestId('your-rating-amenities')).toHaveTextContent("What's thereWater");
    expect(screen.getByTestId('your-rating-note')).toHaveTextContent('Only you see this. You rated it 2 days ago.');
    await fireEvent.press(screen.getByTestId('court-rate'));
    expect(onRate).toHaveBeenCalledWith('ck9', 'c2', '2026-12-16T10:00:00Z');
    await fireEvent.press(screen.getByTestId('court-rank'));
    expect(onRank).toHaveBeenCalledWith('c1');
  });

  it('offers Rate within the 48 hour window before any rating exists', async () => {
    await render(
      <YourRating
        mine={{ ...EMPTY_MY_RATING, rate: { checkinId: 'ck1', courtId: 'c1', checkedInAt: '2026-12-16T10:00:00Z' } }}
        onRate={() => {}}
        onRank={() => {}}
      />,
    );
    expect(screen.getByText(/Ratings stay open for 48 hours/)).toBeTruthy();
    expect(screen.getByTestId('court-rate')).toBeTruthy();
    expect(screen.queryByTestId('court-rank')).toBeNull();
    expect(screen.queryByTestId('your-rating-note')).toBeNull();
  });

  it('renders nothing for a court the player has not played', async () => {
    await render(<YourRating mine={EMPTY_MY_RATING} onRate={() => {}} onRank={() => {}} />);
    expect(screen.queryByTestId('court-your-rating')).toBeNull();
  });
});

describe('server rows', () => {
  it('maps my_court_rating, with nothing for a missing row', () => {
    expect(toMyCourtRating(null)).toEqual(EMPTY_MY_RATING);
    expect(toMyCourtRating({ rating: null, rate: null, rank_court_id: null })).toEqual(EMPTY_MY_RATING);
  });

  it('maps rating_form to a profile and refuses what it does not understand', () => {
    expect(toRatingProfile({ kind: 'bubble', access: 'pay_and_play', lit: true, surfaces: ['clay', 'lava', 'hard'] })).toEqual({
      kind: 'bubble',
      access: 'pay_and_play',
      lit: true,
      surfaces: ['clay', 'hard'],
    });
    expect(toRatingProfile({ kind: 'bubble', access: 'pay_and_play', lit: true, surfaces: ['clay'] })?.surfaces).toEqual([]);
    expect(toRatingProfile({ kind: 'cave', access: 'public' })).toBeNull();
    expect(toRatingProfile({ kind: 'outdoor', access: 'private' })).toBeNull();
    expect(toRatingProfile(null)).toBeNull();
    // The court comes along for a rate sheet opened from a nudge by check-in id alone.
    expect(toRatingProfile({ court_id: 'c1', kind: 'outdoor', access: 'public' })?.courtId).toBe('c1');
  });

  it('reads typical lead time from 3 answers and the surface per surface played', () => {
    const s = toCourtSummary({
      ratings: 8,
      lead_time: { same_day: 1, '1_2_days': 3, n: 4 },
      surfaces: [
        { surface: 'clay', mean: 3.8, n: 4 },
        { surface: 'lava', mean: 5, n: 9 },
        { surface: 'hard', mean: 3, n: 2 },
      ],
    });
    expect(s?.leadTime).toEqual({ top: '1_2_days', count: 3, n: 4 });
    expect(s?.surfaces).toEqual([{ surface: 'clay', mean: 3.8, n: 4 }]);
    expect(toCourtSummary({ lead_time: { same_day: 2, n: 2 } })?.leadTime).toBeNull();
    expect(toCourtSummary({})?.leadTime).toBeNull();
  });
});
