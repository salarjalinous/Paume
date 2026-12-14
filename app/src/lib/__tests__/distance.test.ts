import { formatDistanceFor } from '@/lib/geo/format';
import { coarsen, distanceMeters, isValidLatLng } from '@/lib/geo/distance';

describe('distanceMeters', () => {
  it('is zero for the same point', () => {
    const p = { latitude: 40.7794, longitude: -73.9632 };
    expect(distanceMeters(p, p)).toBe(0);
  });

  it('matches a known Manhattan distance', () => {
    // The Met to Bowling Green is about 9.2 km in a straight line.
    const met = { latitude: 40.7794, longitude: -73.9632 };
    const bowlingGreen = { latitude: 40.7056, longitude: -74.0134 };
    const d = distanceMeters(met, bowlingGreen);
    expect(d).toBeGreaterThan(9_100);
    expect(d).toBeLessThan(9_350);
  });

  it('is symmetric', () => {
    const a = { latitude: 40.7, longitude: -74 };
    const b = { latitude: 40.8, longitude: -73.9 };
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });
});

describe('coarsen', () => {
  it('rounds to 3 decimals (about 110 m) by default', () => {
    expect(coarsen({ latitude: 40.778123, longitude: -73.962987 })).toEqual({
      latitude: 40.778,
      longitude: -73.963,
    });
  });
});

describe('isValidLatLng', () => {
  it('rejects out-of-range and non-finite values', () => {
    expect(isValidLatLng({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidLatLng({ latitude: 0, longitude: 181 })).toBe(false);
    expect(isValidLatLng({ latitude: NaN, longitude: 0 })).toBe(false);
    expect(isValidLatLng({ latitude: 40.7, longitude: -74 })).toBe(true);
  });
});

describe('formatDistanceFor', () => {
  it('uses miles in the US and kilometres elsewhere', () => {
    expect(formatDistanceFor(1900, 'us')).toBe('1.2 mi');
    expect(formatDistanceFor(60, 'us')).toBe('200 ft');
    expect(formatDistanceFor(1900, 'metric')).toBe('1.9 km');
    expect(formatDistanceFor(340, 'metric')).toBe('340 m');
  });
});
