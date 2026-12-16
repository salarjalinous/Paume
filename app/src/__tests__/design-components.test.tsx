import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { BusyHistogram, MIN_HOURS_WITH_DATA } from '@/components/busyness/busy-histogram';
import { BusyTicks, freeCourtsLine } from '@/components/busyness/busy-ticks';
import { CourtGlyph } from '@/components/court/court-glyph';
import {
  BallDrawing,
  CourtPair,
  CourtWithPlayer,
  NetDrawing,
  SurfacesToPlay,
} from '@/components/illustrations/drawings';
import { EmptyState } from '@/components/ui/empty-state';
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

const hidden = { includeHiddenElements: true };

describe('CourtGlyph', () => {
  it('draws every line in the surface line color', async () => {
    await render(<CourtGlyph surface="hard" testID="glyph" />);
    for (const id of ['net', 'center-service', 'service-far', 'singles-left', 'baseline-near']) {
      expect(screen.getByTestId(`glyph-${id}`, hidden)).toHaveStyle({ backgroundColor: SurfaceLineColors.light.hard });
    }
  });

  it('keeps the center service line between the service lines in a hero drawing', async () => {
    await render(<CourtGlyph surface="clay" width={350} orientation="landscape" posts testID="glyph" />);
    const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(`glyph-${id}`, hidden).props.style);
    const center = flat('center-service');
    const far = flat('service-far');
    const near = flat('service-near');
    expect(screen.getByTestId('glyph', hidden)).toHaveStyle({ width: 350 });
    expect(center.left).toBeCloseTo(far.left, 0);
    expect(center.left + center.width).toBeCloseTo(near.left + near.width, 0);
    // Net in the middle, out past the doubles sidelines to the posts.
    const net = flat('net');
    expect(net.left + net.width / 2).toBeCloseTo(350 / 2, 0);
    expect(net.top).toBeLessThan(flat('doubles-left').top);
    // Posts are small dots at the ends of the net, a few strokes wide.
    const post = flat('post-start');
    expect(post.width).toBeLessThan(10);
    expect(post.top + post.height / 2).toBeCloseTo(net.top + net.width / 2, 0);
  });

  it('is dashed and faint for a surface not played yet', async () => {
    await render(<CourtGlyph surface="carpet" faint testID="glyph" />);
    expect(screen.getByTestId('glyph', hidden)).toHaveStyle({ opacity: 0.5 });
    // Dashes have no line ids; the outline breaks into many pieces.
    expect(screen.queryByTestId('glyph-baseline-far', hidden)).toBeNull();
  });
});

describe('EmptyState and drawings', () => {
  it('shows the words and action, and hides the drawing from screen readers', async () => {
    const onPress = jest.fn();
    await render(
      <EmptyState
        testID="empty"
        art={<NetDrawing testID="net" />}
        title="See where friends play"
        body="Only people you approve see your check-ins."
        action={{ label: 'Sign in', onPress, testID: 'empty-action' }}
      />,
    );
    expect(screen.getByRole('header', { name: 'See where friends play' })).toBeTruthy();
    expect(screen.queryByTestId('net')).toBeNull();
    expect(screen.getByTestId('net', hidden)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('empty-action'));
    expect(onPress).toHaveBeenCalled();
  });

  it('draws the net at the width asked', async () => {
    await render(<NetDrawing width={280} testID="net" />);
    expect(screen.getByTestId('net', hidden)).toHaveStyle({ width: 280 });
  });

  it('draws the other line drawings without crashing', async () => {
    await render(
      <>
        <SurfacesToPlay testID="a" />
        <CourtPair testID="b" />
        <CourtWithPlayer testID="c" />
        <BallDrawing testID="d" />
      </>,
    );
    for (const id of ['a', 'b', 'c', 'd']) expect(screen.getByTestId(id, hidden)).toBeTruthy();
  });
});

describe('ScoreFigure (Rule 2)', () => {
  it('shows the score only beside its count and recency', async () => {
    await render(<ScoreFigure score={8.43} n={312} lastRatedAt="2026-06-11T10:00:00Z" yourRank={2} now={NOW} />);
    expect(screen.getByText('8.4')).toBeTruthy();
    expect(screen.getByText("Players' preference")).toBeTruthy();
    expect(screen.getByText(/8\.4 of 10 from head-to-head picks by 312 players, latest 2 days ago/)).toBeTruthy();
    expect(screen.getByLabelText(/Players' preference, 8\.4 of 10 from head-to-head picks by 312 players/)).toBeTruthy();
  });

  it('hides the number below the minimum count', async () => {
    await render(<ScoreFigure score={9.9} n={MIN_SCORE_PLAYERS - 1} lastRatedAt={null} />);
    expect(screen.queryByText('9.9')).toBeNull();
    expect(screen.getByText('Not enough ratings yet')).toBeTruthy();
  });

  it('flags a score from 10 to 24 players as new', async () => {
    await render(<ScoreFigure score={7.2} n={14} isNew lastRatedAt={null} />);
    expect(screen.getByText('7.2')).toBeTruthy();
    expect(screen.getByText(/by 14 players, a new score/)).toBeTruthy();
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
