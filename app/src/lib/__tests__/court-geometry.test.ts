import { ALLEY_M, COURT_M, courtLines, dashSegment, layoutCourt, type LineId } from '@/lib/courts/geometry';

const byId = <T extends { id: LineId }>(xs: T[], id: LineId) => xs.find((x) => x.id === id)!;

describe('court lines in meters (ITF dimensions)', () => {
  const lines = courtLines();

  it('is 23.77 m by 10.97 m with singles sidelines 1.37 m inside', () => {
    expect(byId(lines, 'baseline-near').y1).toBeCloseTo(23.77);
    expect(byId(lines, 'doubles-right').x1).toBeCloseTo(10.97);
    expect(ALLEY_M).toBeCloseTo(1.37);
    expect(byId(lines, 'singles-left').x1).toBeCloseTo(1.37);
    expect(byId(lines, 'singles-right').x1).toBeCloseTo(10.97 - 1.37);
    expect(byId(lines, 'singles-right').x1 - byId(lines, 'singles-left').x1).toBeCloseTo(COURT_M.singlesWidth);
  });

  it('puts the service lines 6.40 m from the net, between the singles sidelines only', () => {
    const net = byId(lines, 'net').y1;
    expect(net).toBeCloseTo(23.77 / 2);
    for (const id of ['service-far', 'service-near'] as const) {
      const s = byId(lines, id);
      expect(Math.abs(s.y1 - net)).toBeCloseTo(6.4);
      expect(s.x1).toBeCloseTo(1.37);
      expect(s.x2).toBeCloseTo(10.97 - 1.37);
    }
  });

  it('runs the center service line only from one service line to the other', () => {
    const c = byId(lines, 'center-service');
    expect(c.x1).toBeCloseTo(10.97 / 2);
    expect(c.y1).toBeCloseTo(byId(lines, 'service-far').y1);
    expect(c.y2).toBeCloseTo(byId(lines, 'service-near').y1);
  });

  it('has a 10 cm center mark on each baseline and a net out to the posts when asked', () => {
    const far = byId(lines, 'center-mark-far');
    const near = byId(lines, 'center-mark-near');
    expect(far.y2 - far.y1).toBeCloseTo(0.1);
    expect(near.y2).toBeCloseTo(23.77);
    expect(byId(lines, 'net').x1).toBe(0);
    const withPosts = byId(courtLines({ posts: true }), 'net');
    expect(withPosts.x1).toBeCloseTo(-0.914);
    expect(withPosts.x2).toBeCloseTo(10.97 + 0.914);
  });
});

describe('layoutCourt', () => {
  // 10 points per meter, 1 point lines: every number below is meters times ten.
  it('centers each line on its true position (portrait)', () => {
    const l = layoutCourt({ scale: 10, stroke: 1 });
    expect(l.width).toBeCloseTo(110.7);
    expect(l.height).toBeCloseTo(238.7);
    const service = byId(l.segments, 'service-far');
    expect(service.top).toBeCloseTo(54.85);
    expect(service.left).toBeCloseTo(13.7);
    expect(service.width).toBeCloseTo(83.3);
    const center = byId(l.segments, 'center-service');
    expect(center.left).toBeCloseTo(54.85);
    expect(center.top).toBeCloseTo(54.85);
    expect(center.height).toBeCloseTo(129);
    expect(byId(l.segments, 'net').top).toBeCloseTo(118.85);
    expect(byId(l.segments, 'singles-right').left).toBeCloseTo(96);
  });

  it('turns the court a quarter in landscape: net upright, service lines 6.40 m either side', () => {
    const l = layoutCourt({ scale: 10, stroke: 1, orientation: 'landscape' });
    expect(l.width).toBeCloseTo(238.7);
    expect(l.height).toBeCloseTo(110.7);
    const net = byId(l.segments, 'net');
    expect(net.width).toBe(1);
    expect(net.left).toBeCloseTo(118.85);
    expect(byId(l.segments, 'service-far').left).toBeCloseTo(54.85);
    expect(byId(l.segments, 'service-near').left).toBeCloseTo(182.85);
    const center = byId(l.segments, 'center-service');
    expect(center.top).toBeCloseTo(54.85);
    expect(center.left).toBeCloseTo(54.85);
    expect(center.width).toBeCloseTo(129);
  });

  it('leaves room for the net posts and maps court points into the drawing', () => {
    const l = layoutCourt({ scale: 10, stroke: 1, orientation: 'landscape', posts: true });
    expect(l.height).toBeCloseTo(110.7 + 18.28);
    expect(byId(l.segments, 'net').top).toBe(0);
    expect(byId(l.segments, 'doubles-left').top).toBeCloseTo(9.14);
    expect(l.point(0, 0)).toEqual({ x: 0.5, y: expect.closeTo(9.64) });
  });

  it('drops center marks in tiny drawings and lengthens them in large ones', () => {
    const tiny = layoutCourt({ scale: 2, stroke: 1, centerMarkMin: 2.5, centerMarkMinScale: 2.5 });
    expect(tiny.segments.some((s) => s.id.startsWith('center-mark'))).toBe(false);
    const big = layoutCourt({ scale: 10, stroke: 1, centerMarkMin: 2.5, centerMarkMinScale: 2.5 });
    expect(byId(big.segments, 'center-mark-far').height).toBeCloseTo(3.5);
  });

  it('snaps to the pixel grid with every stroke the same width', () => {
    const snap = (v: number) => Math.round(v * 3) / 3;
    const l = layoutCourt({ scale: 4.1, stroke: 1.25, snap });
    const thin = l.segments.map((s) => Math.min(s.width, s.height));
    expect(new Set(thin).size).toBe(1);
    for (const s of l.segments) expect(Math.abs(s.left * 3 - Math.round(s.left * 3))).toBeLessThan(1e-9);
  });
});

it('dashSegment splits a line into dashes that stay inside it', () => {
  const dashes = dashSegment({ id: 'net', left: 0, top: 5, width: 20, height: 1 }, 4, 2);
  expect(dashes.map((d) => d.left)).toEqual([0, 6, 12, 18]);
  expect(dashes[3].width).toBe(2);
  expect(dashes.every((d) => d.top === 5 && d.height === 1)).toBe(true);
});
