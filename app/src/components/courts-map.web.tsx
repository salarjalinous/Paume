import type { NearbyCourt } from '@/lib/courts/nearby';
import type { LatLng } from '@/lib/courts/types';
import type { Viewport } from '@/lib/courts/viewport';
import type { VenueIndex } from '@/lib/venues/venues';

/** Web has no Mapbox build; Explore shows its list instead. */
export const hasMapboxToken = false;

export type CameraTarget = { center: LatLng; zoom: number; key: number };

export function CourtsMap(_props: {
  camera: CameraTarget;
  showUser: boolean;
  courts: readonly NearbyCourt[];
  venues?: VenueIndex;
  selectedId?: string | null;
  onSelectCourt: (id: string) => void;
  onPressMap?: () => void;
  onViewport?: (v: Viewport) => void;
}) {
  return null;
}
