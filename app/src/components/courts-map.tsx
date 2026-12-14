import Mapbox, { Camera, CircleLayer, LocationPuck, MapView, ShapeSource } from '@rnmapbox/maps';
import { useMemo } from 'react';
import { StyleSheet } from 'react-native';

import { SurfaceColors } from '@/constants/theme';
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
  onSelectCourt: (id: string) => void;
};

const surfaceColor = [
  'match',
  ['get', 'surface'],
  ...Object.entries(SurfaceColors).flat(),
  SurfaceColors.unknown,
] as const;

export function CourtsMap({ center, zoom = 13, showUser, courts, onSelectCourt }: Props) {
  const shape = useMemo(() => courtsToGeoJSON(courts), [courts]);

  return (
    <MapView style={StyleSheet.absoluteFill} scaleBarEnabled={false} logoEnabled attributionEnabled>
      <Camera
        defaultSettings={{ centerCoordinate: [center.longitude, center.latitude], zoomLevel: zoom }}
        centerCoordinate={[center.longitude, center.latitude]}
        zoomLevel={zoom}
        animationDuration={600}
      />
      {showUser && <LocationPuck puckBearingEnabled={false} />}
      <ShapeSource
        id="courts"
        shape={shape}
        onPress={(e) => {
          const id = e.features[0]?.properties?.id;
          if (typeof id === 'string') onSelectCourt(id);
        }}>
        <CircleLayer
          id="courts-circle"
          style={{
            circleRadius: ['interpolate', ['linear'], ['get', 'count'], 1, 7, 20, 13],
            circleColor: surfaceColor as unknown as string,
            circleOpacity: ['case', ['get', 'scores'], 1, 0.45],
            circleStrokeColor: '#F6F3EC',
            circleStrokeWidth: 2,
          }}
        />
      </ShapeSource>
    </MapView>
  );
}
