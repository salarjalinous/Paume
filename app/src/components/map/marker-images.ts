import type { CourtSurface } from '@/lib/courts/types';

/**
 * Map markers: a court seen from above in the surface color on chalk paper
 * (docs/design/visual-concepts.md rule 1). Generated at 1x, 2x and 3x; Metro picks
 * the density. Keys match `['concat', 'court-', ['get', 'surface']]` in the map layer.
 */
export const MARKER_IMAGES: Record<`court-${CourtSurface}`, number> = {
  'court-clay': require('../../../assets/images/markers/court-clay.png'),
  'court-green_clay': require('../../../assets/images/markers/court-green_clay.png'),
  'court-grass': require('../../../assets/images/markers/court-grass.png'),
  'court-artificial_grass': require('../../../assets/images/markers/court-artificial_grass.png'),
  'court-hard': require('../../../assets/images/markers/court-hard.png'),
  'court-carpet': require('../../../assets/images/markers/court-carpet.png'),
  'court-other': require('../../../assets/images/markers/court-other.png'),
  'court-unknown': require('../../../assets/images/markers/court-unknown.png'),
};
