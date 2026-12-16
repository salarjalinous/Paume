import Mapbox, { Camera, Images, LocationPuck, MapView, ShapeSource, StyleURL, SymbolLayer } from '@rnmapbox/maps';
import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';

import { MARKER_IMAGES } from '@/components/map/marker-images';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { courtsToGeoJSON, pinIdFor } from '@/lib/courts/geojson';
import type { NearbyCourt } from '@/lib/courts/nearby';
import type { LatLng } from '@/lib/courts/types';
import { viewportFromMapState, type Viewport } from '@/lib/courts/viewport';
import { EMPTY_VENUES, type VenueIndex } from '@/lib/venues/venues';

const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
if (token) Mapbox.setAccessToken(token);
// Mapbox telemetry sends device location to Mapbox; Paume never shares precise
// location with analytics vendors (AGENTS.md privacy defaults), so it stays off.
Mapbox.setTelemetryEnabled(false);

export const hasMapboxToken = Boolean(token);

/**
 * Where the camera should go. The camera moves only when `key` changes (first load,
 * "my location", a search result), never because courts loaded, so browsing is never
 * yanked back.
 */
export type CameraTarget = { center: LatLng; zoom: number; key: number };

type Props = {
  camera: CameraTarget;
  showUser: boolean;
  courts: readonly NearbyCourt[];
  /** Venues of the courts: one pin per venue (lib/courts/geojson.ts). */
  venues?: VenueIndex;
  selectedId?: string | null;
  onSelectCourt: (id: string) => void;
  /** Tap on the map away from a court. */
  onPressMap?: () => void;
  /** The map came to rest: where it is looking now. */
  onViewport?: (v: Viewport) => void;
};

/**
 * Courts as small line-drawn courts in their surface color, one pin per venue drawn like
 * the venue's row open today. Courts that earn no points today (closed, out of season) are
 * drawn faint. The selected court's pin (its venue's pin) is larger.
 */
export function CourtsMap({
  camera,
  showUser,
  courts,
  venues = EMPTY_VENUES,
  selectedId,
  onSelectCourt,
  onPressMap,
  onViewport,
}: Props) {
  const scheme = useColorScheme();
  const shape = useMemo(() => courtsToGeoJSON(courts, venues), [courts, venues]);
  const selectedPin = useMemo(
    () => pinIdFor(selectedId, shape.features.map((f) => f.properties), venues) ?? '',
    [selectedId, shape, venues],
  );
  const ref = useRef<Camera>(null);
  const firstKey = useRef(camera.key);

  useEffect(() => {
    if (camera.key === firstKey.current) return;
    ref.current?.setCamera({
      centerCoordinate: [camera.center.longitude, camera.center.latitude],
      zoomLevel: camera.zoom,
      animationDuration: 700,
      animationMode: 'easeTo',
    });
    // Only a new key moves the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera.key]);

  return (
    <MapView
      style={StyleSheet.absoluteFill}
      styleURL={scheme === 'dark' ? StyleURL.Dark : StyleURL.Light}
      scaleBarEnabled={false}
      logoEnabled
      attributionEnabled
      onPress={onPressMap}
      onMapIdle={(state) => {
        const p = state?.properties;
        if (!p?.center || !p.bounds) return;
        onViewport?.(viewportFromMapState(p.center, p.bounds.ne, p.bounds.sw, p.zoom));
      }}>
      <Camera
        ref={ref}
        defaultSettings={{
          centerCoordinate: [camera.center.longitude, camera.center.latitude],
          zoomLevel: camera.zoom,
        }}
      />
      {showUser && <LocationPuck puckBearingEnabled={false} />}
      <Images images={MARKER_IMAGES} />
      <ShapeSource
        id="courts"
        shape={shape}
        hitbox={{ width: 44, height: 44 }}
        onPress={(e) => {
          const id = e.features[0]?.properties?.id;
          if (typeof id === 'string') onSelectCourt(id);
        }}>
        <SymbolLayer
          id="courts-glyph"
          style={{
            iconImage: ['concat', 'court-', ['get', 'surface']],
            iconSize: ['case', ['==', ['get', 'id'], selectedPin], 1.7, 1],
            iconOpacity: ['case', ['get', 'scores'], 1, 0.5],
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
            symbolSortKey: ['case', ['==', ['get', 'id'], selectedPin], 1, 0],
          }}
        />
      </ShapeSource>
    </MapView>
  );
}
