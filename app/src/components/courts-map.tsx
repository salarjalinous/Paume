import Mapbox, { Camera, Images, LocationPuck, MapView, ShapeSource, StyleURL, SymbolLayer } from '@rnmapbox/maps';
import { useMemo } from 'react';
import { StyleSheet } from 'react-native';

import { MARKER_IMAGES } from '@/components/map/marker-images';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { courtsToGeoJSON } from '@/lib/courts/geojson';
import type { NearbyCourt } from '@/lib/courts/nearby';
import type { LatLng } from '@/lib/courts/types';

const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
if (token) Mapbox.setAccessToken(token);
// Mapbox telemetry sends device location to Mapbox; Paume never shares precise
// location with analytics vendors (AGENTS.md privacy defaults), so it stays off.
Mapbox.setTelemetryEnabled(false);

export const hasMapboxToken = Boolean(token);

type Props = {
  center: LatLng;
  zoom?: number;
  showUser: boolean;
  courts: readonly NearbyCourt[];
  selectedId?: string | null;
  onSelectCourt: (id: string) => void;
  /** Tap on the map away from a court. */
  onPressMap?: () => void;
};

/**
 * Courts as small line-drawn courts in their surface color. Courts that earn no
 * points today (closed, out of season) are drawn faint. The selected court is larger.
 */
export function CourtsMap({ center, zoom = 13, showUser, courts, selectedId, onSelectCourt, onPressMap }: Props) {
  const scheme = useColorScheme();
  const shape = useMemo(() => courtsToGeoJSON(courts), [courts]);

  return (
    <MapView
      style={StyleSheet.absoluteFill}
      styleURL={scheme === 'dark' ? StyleURL.Dark : StyleURL.Light}
      scaleBarEnabled={false}
      logoEnabled
      attributionEnabled
      onPress={onPressMap}>
      <Camera
        defaultSettings={{ centerCoordinate: [center.longitude, center.latitude], zoomLevel: zoom }}
        centerCoordinate={[center.longitude, center.latitude]}
        zoomLevel={zoom}
        animationDuration={600}
      />
      {showUser && <LocationPuck puckBearingEnabled={false} />}
      <Images images={MARKER_IMAGES} />
      <ShapeSource
        id="courts"
        shape={shape}
        onPress={(e) => {
          const id = e.features[0]?.properties?.id;
          if (typeof id === 'string') onSelectCourt(id);
        }}>
        <SymbolLayer
          id="courts-glyph"
          style={{
            iconImage: ['concat', 'court-', ['get', 'surface']],
            iconSize: ['case', ['==', ['get', 'id'], selectedId ?? ''], 1.7, 1],
            iconOpacity: ['case', ['get', 'scores'], 1, 0.5],
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
            symbolSortKey: ['case', ['==', ['get', 'id'], selectedId ?? ''], 1, 0],
          }}
        />
      </ShapeSource>
    </MapView>
  );
}
