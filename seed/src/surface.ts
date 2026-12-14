import type { CourtSurface } from './types.ts';

/**
 * Maps free-text surface names from OpenStreetMap and NYC Parks to Paume's surfaces.
 * Tennis note: in the US "clay" is usually Har-Tru (green clay, fast-dry), which plays
 * differently from European red clay. Only an explicit "red" or "terre battue" is red
 * clay; a bare "clay" from NYC Parks is treated as green clay, and from OSM as clay
 * pending review.
 */
const RULES: Array<[RegExp, CourtSurface]> = [
  [/har-?tru|green.?clay|fast.?dry|hydro.?court/i, 'green_clay'],
  [/red.?clay|terre.?battue/i, 'clay'],
  [/\bclay\b/i, 'clay'],
  [/artificial.?(grass|turf)|synthetic.?grass|astro.?turf/i, 'artificial_grass'],
  [/\bgrass\b/i, 'grass'],
  [/carpet/i, 'carpet'],
  [/hard|asphalt|concrete|acrylic|deco.?turf|laykold|plexicushion|rebound|cushion/i, 'hard'],
  [/tartan|rubber|wood|paving_stones|sett|gravel|dirt|sand/i, 'other'],
];

export function mapSurface(raw: string | null | undefined, opts: { bareClayIsGreen?: boolean } = {}): CourtSurface {
  if (!raw || !raw.trim()) return 'unknown';
  for (const [re, surface] of RULES) {
    if (re.test(raw)) {
      if (surface === 'clay' && opts.bareClayIsGreen && !/red|terre/i.test(raw)) return 'green_clay';
      return surface;
    }
  }
  return 'unknown';
}

/** Distinct surfaces, dropping 'unknown' when anything is known. */
export function mergeSurfaces(list: CourtSurface[]): CourtSurface[] {
  const known = [...new Set(list.filter((s) => s !== 'unknown'))].sort();
  return known.length ? known : ['unknown'];
}
