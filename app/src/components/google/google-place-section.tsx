import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { GoogleMapsLogo } from '@/components/google/google-maps-logo';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { GooglePlace } from '@/lib/google/places';

export { GOOGLE_ATTRIBUTION_FONT } from '@/components/google/google-maps-logo';
const PHOTO_H = 160;

type Props = {
  place: GooglePlace | null;
  loading: boolean;
  /** Google Maps search for the court: the free fallback when there is no live content. */
  searchUrl: string;
};

/**
 * Google Maps content on a court page, under what Paume players say and set apart on its
 * own background (docs/specs/google-places.md). Shown live, never stored. Follows
 * Google's attribution rules: the Google Maps logo (or its text fallback) at the top of the
 * block, every author of every photo credited with a link to their profile, and a way to
 * open the place on Google Maps.
 * Never placed on the Mapbox map.
 */
export function GooglePlaceSection({ place, loading, searchUrl }: Props) {
  const theme = useTheme();
  const open = (url: string | null) => url && Linking.openURL(url);

  if (loading) {
    return (
      <View style={styles.loading} testID="google-loading">
        <ActivityIndicator size="small" accessibilityLabel="Loading from Google Maps" />
      </View>
    );
  }
  const hasContent = place && (place.rating !== null || place.photos.length > 0);
  if (!place || !hasContent) {
    return (
      <View testID="google-link-only">
        <TextButton label="Look it up on Google Maps" onPress={() => open(place?.mapsUri ?? searchUrl)} />
      </View>
    );
  }

  return (
    <View style={[styles.block, { backgroundColor: theme.backgroundElement }]} testID="google-place">
      <GoogleMapsLogo />
      {place.rating !== null ? (
        <ThemedText type="small" testID="google-rating">
          {place.rating.toFixed(1)} out of 5 from {place.ratingCount.toLocaleString('en-US')}{' '}
          {place.ratingCount === 1 ? 'review' : 'reviews'}
        </ThemedText>
      ) : null}
      {place.photos.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
          {place.photos.map((p, i) => {
            const w = p.width && p.height ? Math.round((PHOTO_H * p.width) / p.height) : PHOTO_H * 1.5;
            const names = p.authors.map((a) => a.name).join(', ');
            return (
              <View key={p.uri} style={{ width: Math.min(Math.max(w, 120), 280) }} testID={`google-photo-${i}`}>
                <Pressable
                  onPress={() => open(p.mapsUri ?? place.mapsUri)}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={names ? `Photo by ${names}, open on Google Maps` : 'Open on Google Maps'}>
                  <Image source={{ uri: p.uri }} style={[styles.photo, { backgroundColor: theme.backgroundSelected }]} />
                </Pressable>
                {/* Every author, each linked to their profile (Google: always credit the author). */}
                <View style={styles.authors} testID={`google-photo-${i}-authors`}>
                  {p.authors.map((a, j) => (
                    <Pressable
                      key={`${a.name}-${j}`}
                      onPress={() => open(a.uri)}
                      disabled={!a.uri}
                      hitSlop={6}
                      accessibilityRole={a.uri ? 'link' : 'text'}
                      accessibilityLabel={a.uri ? `${a.name}, open profile` : a.name}
                      testID={`google-photo-${i}-author-${j}`}>
                      <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                        {j < p.authors.length - 1 ? `${a.name},` : a.name}
                      </ThemedText>
                    </Pressable>
                  ))}
                </View>
              </View>
            );
          })}
        </ScrollView>
      ) : null}
      {place.mapsUri ? (
        <TextButton label="Open in Google Maps" onPress={() => open(place.mapsUri)} testID="google-open" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { minHeight: 44, justifyContent: 'center', alignItems: 'flex-start' },
  block: { borderRadius: Radius.control, padding: Spacing.three, gap: Spacing.two },
  photos: { gap: Spacing.two },
  photo: { height: PHOTO_H, width: '100%', borderRadius: Radius.control - 4 },
  authors: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.one },
});
