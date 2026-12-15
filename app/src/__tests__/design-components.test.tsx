import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { BusyHistogram, MIN_HOURS_WITH_DATA } from '@/components/busyness/busy-histogram';
import { BusyTicks, freeCourtsLine } from '@/components/busyness/busy-ticks';
import { CourtGlyph } from '@/components/court/court-glyph';
import { MIN_SCORE_PLAYERS, ScoreFigure } from '@/components/court/score-figure';
import { MeterBar } from '@/components/ratings/meter-bar';
import { ChoiceRow } from '@/components/ui/choice-row';
import { SurfaceLineColors } from '@/constants/theme';
import { formatRecency } from '@/lib/time/recency';

jest.mock('@/global.css', () => ({}));

const NOW = new Date('2026-06-13T15:00:00Z');

describe('formatRecency', () => {
  it.each([
    ['2026-06-13T09:00:00Z', 'today'],
    ['2026-06-12T09:00:00Z', 'yesterday'],
    ['2026-06-10T09:00:00Z', '3 days ago'],
    ['2026-05-20T09:00:00Z', '3 weeks ago'],
    ['2026-01-10T09:00:00Z', '5 months ago'],
  ])('%s is %s', (iso, text) => {
    expect(formatRecency(iso, NOW)).toBe(text);
  });
});

describe('CourtGlyph', () => {
  it('draws in the surface line color', async () => {
    await render(<CourtGlyph surface="hard" testID="glyph" />);
    expect(screen.getByTestId('glyph', { includeHiddenElements: true })).toHaveStyle({
      borderColor: SurfaceLineColors.light.hard,
      borderStyle: 'solid',
    });
  });

  it('is dashed for a surface not played yet, and sized for a hero drawing', async () => {
    await render(<CourtGlyph surface="carpet" faint width={350} orientation="landscape" testID="glyph" />);
    expect(screen.getByTestId('glyph', { includeHiddenElements: true })).toHaveStyle({
      borderStyle: 'dashed',
      width: 350,
    });
  });
});

describe('ScoreFigure (Rule 2)', () => {
  it('shows the score only beside its count and recency', async () => {
    await render(<ScoreFigure score={8.43} n={312} lastRatedAt="2026-06-11T10:00:00Z" yourRank={2} now={NOW} />);
    expect(screen.getByText('8.4')).toBeTruthy();
    expect(screen.getByText(/from 312 players, latest 2 days ago/)).toBeTruthy();
    expect(screen.getByLabelText(/Players' score 8.4 out of 10, from 312 players/)).toBeTruthy();
  });

  it('hides the number below the minimum count', async () => {
    await render(<ScoreFigure score={9.9} n={MIN_SCORE_PLAYERS - 1} lastRatedAt={null} />);
    expect(screen.queryByText('9.9')).toBeNull();
    expect(screen.getByText('Not enough ratings yet')).toBeTruthy();
  });

  it('small size says New when there is no score', async () => {
    await render(<ScoreFigure score={null} n={0} lastRatedAt={null} size="small" />);
    expect(screen.getByText('New')).toBeTruthy();
  });
});

describe('MeterBar', () => {
  it('reads a mean with its count', async () => {
    await render(<MeterBar mode="read" label="Surface" value={4.26} n={198} />);
    expect(screen.getByLabelText('Surface 4.3 of 5 from 198 players')).toBeTruthy();
  });

  it('input mode is a radio group that can be cleared', async () => {
    function Harness() {
      const [v, setV] = useState<number | null>(null);
      return <MeterBar mode="input" label="Surface" value={v} onChange={setV} low="Rough" high="Pristine" />;
    }
    await render(<Harness />);
    await fireEvent.press(screen.getByTestId('meter-Surface-4'));
    expect(screen.getByTestId('meter-Surface-4')).toHaveProp('accessibilityState', { checked: true });
    await fireEvent.press(screen.getByTestId('meter-Surface-4'));
    expect(screen.getByTestId('meter-Surface-4')).toHaveProp('accessibilityState', { checked: false });
  });
});

describe('ChoiceRow', () => {
  it('selects and clears one option', async () => {
    const onChange = jest.fn();
    await render(
      <ChoiceRow
        label="Wait"
        testID="wait"
        options={[
          { id: 'none', label: 'None' },
          { id: 'short', label: 'Under 15 min' },
        ]}
        value="short"
        onChange={onChange}
      />,
    );
    await fireEvent.press(screen.getByTestId('wait-none'));
    expect(onChange).toHaveBeenLastCalledWith('none');
    await fireEvent.press(screen.getByTestId('wait-short'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe('busyness', () => {
  it('words the live estimate as about, never exact', async () => {
    expect(freeCourtsLine(4, 26)).toBe('About 4 of 26 courts free');
    expect(freeCourtsLine(0, 6)).toBe('All 6 courts in use');
    expect(freeCourtsLine(9, 1)).toBe('About 1 of 1 court free');
  });

  it('BusyTicks never names reporters', async () => {
    await render(<BusyTicks free={4} total={26} reports={9} minutes={30} />);
    expect(screen.getByText('From 9 player reports in the last 30 min')).toBeTruthy();
  });

  it('BusyHistogram draws nothing without enough hours', async () => {
    const sparse = Array.from({ length: 14 }, (_, i) => ({
      hour: 7 + i,
      level: i < MIN_HOURS_WITH_DATA - 1 ? 0.5 : null,
    }));
    const { toJSON } = await render(<BusyHistogram hours={sparse} nowHour={9} dayLabel="Saturday" />);
    expect(toJSON()).toBeNull();
  });

  it('BusyHistogram names the busiest hour', async () => {
    const hours = [0.2, 0.5, 0.9, 0.7, 0.4].map((level, i) => ({
      hour: 8 + i,
      level,
    }));
    await render(<BusyHistogram hours={hours} nowHour={10} dayLabel="Saturday" />);
    expect(screen.getByLabelText('Typical Saturday, busiest around 10 am')).toBeTruthy();
  });
});
