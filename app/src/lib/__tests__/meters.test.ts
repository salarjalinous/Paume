import {
  allowedMeters,
  courtKind,
  describeRating,
  meterApplies,
  profileFromCourt,
  questionsFor,
  scaleMetersFor,
  toMetersPayload,
  type RatingContext,
  type RatingProfile,
} from '@/lib/ratings/meters';

const profile = (p: Partial<RatingProfile>): RatingProfile => ({
  kind: 'outdoor',
  access: 'public',
  lit: false,
  surfaces: [],
  ...p,
});
const day = (p: Partial<RatingProfile>, paid?: boolean | null): RatingContext => ({ profile: profile(p), night: false, paid });
const night = (p: Partial<RatingProfile>, paid?: boolean | null): RatingContext => ({ profile: profile(p), night: true, paid });

const outdoorPublic = day({});
const indoorPaid = night({ kind: 'indoor', access: 'pay_and_play', lit: true });

describe('allowed meters (mirror of rating_meters_allowed)', () => {
  // The same cases as supabase/tests/ratings_v2_test.sql, so app and server cannot drift.
  it.each([
    ['free outdoor', profile({}), null, 'wait,surface,nets_lines,cleanliness,amenities,wind,shade'],
    [
      'permit outdoor, lit',
      profile({ access: 'permit', lit: true }),
      null,
      'wait,surface,nets_lines,cleanliness,amenities,lighting,wind,shade,booking,value,lead_time',
    ],
    [
      'indoor pay and play',
      profile({ kind: 'indoor', access: 'pay_and_play', lit: true }),
      null,
      'surface,nets_lines,cleanliness,amenities,lighting,booking,value,lead_time',
    ],
    [
      'bubble',
      profile({ kind: 'bubble', access: 'pay_and_play', lit: true }),
      null,
      'surface,nets_lines,cleanliness,amenities,lighting,air,temperature,booking,value,lead_time',
    ],
    [
      'members club, guest',
      profile({ access: 'members', lit: true }),
      null,
      'surface,nets_lines,cleanliness,amenities,lighting,wind,shade,paid',
    ],
    [
      'members club, paid',
      profile({ access: 'members', lit: true }),
      true,
      'surface,nets_lines,cleanliness,amenities,lighting,wind,shade,booking,value,lead_time,paid',
    ],
    ['school', profile({ access: 'school', lit: null }), null, 'wait,surface,nets_lines,cleanliness,amenities,wind,shade'],
  ])('%s', (_name, p, paid, expected) => {
    expect(allowedMeters(p, paid).join(',')).toBe(expected);
  });
});

describe('question set per venue type', () => {
  it('free public courts ask wait and nets and lines, never value or booking', () => {
    expect(questionsFor(outdoorPublic)).toEqual(['wait', 'surface', 'nets_lines', 'cleanliness', 'wind', 'shade', 'amenities']);
  });

  it('indoor courts skip wind and shade; paid courts ask lead time, booking and value, not wait', () => {
    expect(questionsFor(indoorPaid)).toEqual([
      'lead_time',
      'surface',
      'nets_lines',
      'cleanliness',
      'lighting',
      'booking',
      'value',
      'amenities',
    ]);
  });

  it('bubbles add air and temperature and skip wind and shade', () => {
    const q = questionsFor(day({ kind: 'bubble', access: 'pay_and_play', lit: true }));
    expect(q).toEqual(expect.arrayContaining(['air', 'temperature', 'lead_time']));
    expect(q).not.toContain('wind');
    expect(q).not.toContain('shade');
    expect(q).not.toContain('lighting');
  });

  it('permit courts are first come and paid: wait and lead time both', () => {
    const q = questionsFor(day({ access: 'permit' }));
    expect(q.slice(0, 2)).toEqual(['wait', 'lead_time']);
    expect(q).toEqual(expect.arrayContaining(['booking', 'value']));
  });

  it('members clubs ask "paid" first and booking, value and lead time only after a yes', () => {
    const guest = questionsFor(day({ access: 'members' }));
    expect(guest[0]).toBe('paid');
    expect(guest).not.toContain('value');
    expect(guest).not.toContain('booking');
    expect(guest).not.toContain('lead_time');
    expect(questionsFor(day({ access: 'members' }, false))).not.toContain('value');
    expect(questionsFor(day({ access: 'members' }, true))).toEqual(expect.arrayContaining(['booking', 'value', 'lead_time']));
  });

  it('asks which surface only at a venue with more than one', () => {
    expect(questionsFor(day({ surfaces: ['hard', 'clay'] }))[0]).toBe('surface_played');
    expect(meterApplies('surface_played', day({ surfaces: [] }))).toBe(false);
  });

  it('asks lighting only at night on lit courts', () => {
    expect(meterApplies('lighting', outdoorPublic)).toBe(false);
    expect(meterApplies('lighting', night({}))).toBe(false);
    expect(meterApplies('lighting', indoorPaid)).toBe(true);
    expect(meterApplies('lighting', { ...indoorPaid, night: false })).toBe(false);
  });

  it('lists the scale meters in sheet order', () => {
    expect(scaleMetersFor(outdoorPublic).map((m) => m.id)).toEqual(['surface', 'nets_lines', 'cleanliness', 'wind', 'shade']);
  });
});

describe('profile from court data', () => {
  it('calls a seasonal indoor row a bubble, like the server', () => {
    expect(courtKind({ indoor: true, seasonOpenMd: 1101 })).toBe('bubble');
    expect(courtKind({ indoor: true, seasonOpenMd: null })).toBe('indoor');
    expect(courtKind({ indoor: null })).toBe('outdoor');
  });

  it('offers surfaces only when the venue has 2 known ones', () => {
    expect(profileFromCourt({ indoor: false, lit: true, access: 'permit' }, ['hard', 'hard', 'unknown']).surfaces).toEqual([]);
    expect(profileFromCourt({ indoor: false, lit: true, access: 'permit' }, ['hard', 'clay', 'hard']).surfaces).toEqual([
      'hard',
      'clay',
    ]);
  });
});

describe('payload', () => {
  it('sends only answered meters that apply, with valid values', () => {
    const payload = toMetersPayload(
      {
        wait: 'under_15',
        lead: 'same_day',
        scales: { surface: 4, lighting: 5, cleanliness: 7, nets_lines: 2.5, wind: 1, value: 3, air: 2 },
        amenities: { water: true, parking: false },
      },
      outdoorPublic,
    );
    expect(payload).toEqual({ wait: 'under_15', surface: 4, wind: 1, amenities: { water: true, parking: false } });
  });

  it('sends the members "paid" answer and unlocks value with it', () => {
    const ctx = day({ access: 'members' });
    expect(toMetersPayload({ paid: false, scales: { value: 4, surface: 5 } }, ctx)).toEqual({ surface: 5, paid: false });
    expect(toMetersPayload({ paid: true, lead: '3_7_days', scales: { value: 4 } }, ctx)).toEqual({
      lead_time: '3_7_days',
      value: 4,
      paid: true,
    });
  });

  it('sends the surface played only where it is asked and offered', () => {
    const venue = day({ surfaces: ['hard', 'clay'] });
    expect(toMetersPayload({ surfacePlayed: 'clay', scales: { surface: 2 } }, venue)).toEqual({
      surface: 2,
      surface_played: 'clay',
    });
    expect(toMetersPayload({ surfacePlayed: 'grass', scales: { surface: 2 } }, venue)).toEqual({ surface: 2 });
    expect(toMetersPayload({ surfacePlayed: 'clay', scales: { surface: 2 } }, outdoorPublic)).toEqual({ surface: 2 });
  });

  it('returns null when nothing about the court was answered', () => {
    expect(toMetersPayload({}, outdoorPublic)).toBeNull();
    expect(toMetersPayload({ scales: { value: 3 } }, outdoorPublic)).toBeNull();
    expect(toMetersPayload({ paid: true }, day({ access: 'members' }))).toBeNull();
    expect(toMetersPayload({ surfacePlayed: 'clay' }, day({ surfaces: ['hard', 'clay'] }))).toBeNull();
  });
});

describe('your rating lines', () => {
  it('reads a stored rating back in words and skips what it does not know', () => {
    expect(
      describeRating({
        surface_played: 'clay',
        lead_time: '1_2_days',
        surface: 4,
        air: 2,
        amenities: { water: true, benches: true, parking: false },
        paid: true,
        stars: 5,
        wind: 9,
      }),
    ).toEqual([
      { id: 'surface_played', label: 'Played on', value: 'Red clay' },
      { id: 'lead_time', label: 'Booked', value: '1 to 2 days' },
      { id: 'surface', label: 'Surface', value: '4 of 5' },
      { id: 'air', label: 'Air', value: '2 of 5' },
      { id: 'amenities', label: "What's there", value: 'Water, Benches' },
      { id: 'paid', label: 'Paid for court time', value: 'Yes' },
    ]);
    expect(describeRating(null)).toEqual([]);
  });
});
