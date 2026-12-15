/**
 * A tennis court seen from above, from the ITF dimensions (Rules of Tennis, Appendix):
 * 23.77 m long, 10.97 m wide for doubles, singles sidelines 1.37 m inside, service
 * lines 6.40 m from the net, the center service line only between the two service
 * lines, a 10 cm center mark on each baseline, and net posts 0.914 m outside the
 * doubles sidelines. Every court drawing in the app is laid out from this, so the
 * lines are where players expect them.
 */
export const COURT_M = {
  length: 23.77,
  doublesWidth: 10.97,
  singlesWidth: 8.23,
  serviceFromNet: 6.4,
  centerMark: 0.1,
  postsOutside: 0.914,
} as const;

/** Distance from a doubles sideline to the singles sideline: 1.37 m. */
export const ALLEY_M = (COURT_M.doublesWidth - COURT_M.singlesWidth) / 2;

export type LineId =
  | 'baseline-far'
  | 'baseline-near'
  | 'doubles-left'
  | 'doubles-right'
  | 'singles-left'
  | 'singles-right'
  | 'service-far'
  | 'service-near'
  | 'center-service'
  | 'center-mark-far'
  | 'center-mark-near'
  | 'net';

/** A straight line in meters. x runs across the court (0 to 10.97), y along it (0 to 23.77). */
export type CourtLine = { id: LineId; x1: number; y1: number; x2: number; y2: number };

/** Every line of the court, in meters, with the court standing portrait (net across). */
export function courtLines({ posts = false }: { posts?: boolean } = {}): CourtLine[] {
  const { length: L, doublesWidth: W, serviceFromNet: S, centerMark: M, postsOutside: P } = COURT_M;
  const a = ALLEY_M;
  const net = L / 2;
  const mid = W / 2;
  return [
    { id: 'baseline-far', x1: 0, y1: 0, x2: W, y2: 0 },
    { id: 'baseline-near', x1: 0, y1: L, x2: W, y2: L },
    { id: 'doubles-left', x1: 0, y1: 0, x2: 0, y2: L },
    { id: 'doubles-right', x1: W, y1: 0, x2: W, y2: L },
    { id: 'singles-left', x1: a, y1: 0, x2: a, y2: L },
    { id: 'singles-right', x1: W - a, y1: 0, x2: W - a, y2: L },
    { id: 'service-far', x1: a, y1: net - S, x2: W - a, y2: net - S },
    { id: 'service-near', x1: a, y1: net + S, x2: W - a, y2: net + S },
    { id: 'center-service', x1: mid, y1: net - S, x2: mid, y2: net + S },
    { id: 'center-mark-far', x1: mid, y1: 0, x2: mid, y2: M },
    { id: 'center-mark-near', x1: mid, y1: L - M, x2: mid, y2: L },
    { id: 'net', x1: posts ? -P : 0, y1: net, x2: posts ? W + P : W, y2: net },
  ];
}

/** A line laid out as a filled rectangle, in points, relative to the drawing's top left. */
export type Segment = { id: LineId; left: number; top: number; width: number; height: number };

export type CourtLayout = {
  /** Size of the whole drawing, including half a stroke around the outline and the net posts. */
  width: number;
  height: number;
  /** Points per meter. */
  scale: number;
  segments: Segment[];
  /** Maps a spot on court, in meters (x across, y along), to a point in the drawing. */
  point(xM: number, yM: number): { x: number; y: number };
};

type LayoutOptions = {
  /** Points per meter. */
  scale: number;
  /** Line width in points. */
  stroke: number;
  orientation?: 'portrait' | 'landscape';
  /** Draw the net out to its posts, 0.914 m past each doubles sideline. */
  posts?: boolean;
  /**
   * Center marks are 10 cm long, too short to see in small drawings. They are drawn
   * at least this long, in points, and left out below `centerMarkMinScale`.
   */
  centerMarkMin?: number;
  centerMarkMinScale?: number;
  /** Rounds a coordinate to the device pixel grid so every stroke renders the same width. */
  snap?: (v: number) => number;
};

/**
 * Lays the court out as rectangles: each line is centered on its true position and is
 * `stroke` wide, so the outline, service boxes and net sit exactly where the ITF puts
 * them at any size.
 */
export function layoutCourt({
  scale,
  stroke: rawStroke,
  orientation = 'portrait',
  posts = false,
  centerMarkMin = 0,
  centerMarkMinScale = 0,
  snap = (v) => v,
}: LayoutOptions): CourtLayout {
  // The stroke is snapped first so line ends and line widths agree to the pixel.
  const stroke = snap(rawStroke) || rawStroke;
  const landscape = orientation === 'landscape';
  const overhang = posts ? COURT_M.postsOutside : 0;
  const half = stroke / 2;
  // Portrait: x across, y along. Landscape turns the court a quarter so the net stands upright.
  const toXY = (xM: number, yM: number) => {
    const across = (xM + overhang) * scale + half;
    const along = yM * scale + half;
    return landscape ? { x: along, y: across } : { x: across, y: along };
  };
  const acrossSize = (COURT_M.doublesWidth + 2 * overhang) * scale + stroke;
  const alongSize = COURT_M.length * scale + stroke;
  const width = landscape ? alongSize : acrossSize;
  const height = landscape ? acrossSize : alongSize;

  const marks = scale >= centerMarkMinScale;
  const markLen = Math.max(COURT_M.centerMark, centerMarkMin / scale);
  const lines = courtLines({ posts })
    .filter((l) => marks || !l.id.startsWith('center-mark'))
    .map((l) => {
      if (l.id === 'center-mark-far') return { ...l, y2: markLen };
      if (l.id === 'center-mark-near') return { ...l, y1: COURT_M.length - markLen };
      return l;
    });

  const thick = stroke;
  const segments = lines.map((l): Segment => {
    const p1 = toXY(l.x1, l.y1);
    const p2 = toXY(l.x2, l.y2);
    const horizontal = Math.abs(p1.y - p2.y) < 1e-9;
    if (horizontal) {
      const left = snap(Math.min(p1.x, p2.x) - half);
      const right = snap(Math.max(p1.x, p2.x) + half);
      return { id: l.id, left, top: snap(p1.y - half), width: right - left, height: thick };
    }
    const top = snap(Math.min(p1.y, p2.y) - half);
    const bottom = snap(Math.max(p1.y, p2.y) + half);
    return { id: l.id, left: snap(p1.x - half), top, width: thick, height: bottom - top };
  });

  return { width: snap(width), height: snap(height), scale, segments, point: toXY };
}

/** Splits a segment into dashes along its length, for a court not played yet. */
export function dashSegment(s: Segment, dash: number, gap: number): Segment[] {
  const horizontal = s.width >= s.height;
  const length = horizontal ? s.width : s.height;
  const out: Segment[] = [];
  for (let at = 0; at < length; at += dash + gap) {
    const d = Math.min(dash, length - at);
    out.push(horizontal ? { ...s, left: s.left + at, width: d } : { ...s, top: s.top + at, height: d });
  }
  return out;
}
