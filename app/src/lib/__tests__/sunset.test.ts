import { isNightAt, sunTimes } from '@/lib/time/sunset';

const NYC = { latitude: 40.7128, longitude: -74.006 };
const PARIS = { latitude: 48.8462, longitude: 2.3372 };
const minutesOff = (a: Date, iso: string) => Math.abs(a.getTime() - Date.parse(iso)) / 60000;

describe('sun times', () => {
  it('New York midsummer sunset is about 8:31 pm EDT', () => {
    const t = sunTimes(new Date('2026-06-21T18:00:00-04:00'), NYC)!;
    expect(minutesOff(t.sunset, '2026-06-21T20:31:00-04:00')).toBeLessThan(5);
    expect(minutesOff(t.sunrise, '2026-06-21T05:25:00-04:00')).toBeLessThan(5);
  });

  it('New York midwinter sunset is about 4:32 pm EST', () => {
    const t = sunTimes(new Date('2026-12-21T12:00:00-05:00'), NYC)!;
    expect(minutesOff(t.sunset, '2026-12-21T16:32:00-05:00')).toBeLessThan(5);
  });

  it('a late evening stays on its own local day', () => {
    const t = sunTimes(new Date('2026-06-21T23:30:00-04:00'), NYC)!;
    expect(minutesOff(t.sunset, '2026-06-21T20:31:00-04:00')).toBeLessThan(5);
  });

  it('works east of Greenwich', () => {
    const t = sunTimes(new Date('2026-06-21T12:00:00+02:00'), PARIS)!;
    expect(minutesOff(t.sunset, '2026-06-21T21:58:00+02:00')).toBeLessThan(6);
  });

  it('decides night sessions', () => {
    expect(isNightAt(new Date('2026-12-15T18:30:00-05:00'), NYC)).toBe(true);
    expect(isNightAt(new Date('2026-12-15T14:00:00-05:00'), NYC)).toBe(false);
    expect(isNightAt(new Date('2026-06-21T05:00:00-04:00'), NYC)).toBe(true);
    expect(isNightAt(new Date('2026-06-21T20:00:00-04:00'), NYC)).toBe(false);
  });

  it('polar day counts as day', () => {
    expect(isNightAt(new Date('2026-06-21T23:59:00Z'), { latitude: 78.2, longitude: 15.6 })).toBe(false);
  });
});
