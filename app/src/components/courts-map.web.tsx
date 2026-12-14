import type { NearbyCourt } from '@/lib/courts/nearby';
import type { LatLng } from '@/lib/courts/types';

/** Web has no Mapbox build; Explore shows its list instead. */
export const hasMapboxToken = false;

export function CourtsMap(_props: {
  center: LatLng;
  zoom?: number;
  showUser: boolean;
  courts: readonly NearbyCourt[];
  onSelectCourt: (id: string) => void;
}) {
  return null;
}
