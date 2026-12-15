import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Radius, Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import type { GooglePlace } from '@/lib/google/places';

/** Google's attribution font. Registered in the root layout. */
export const GOOGLE_ATTRIBUTION_FONT = 'Roboto_400Regular';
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
 * Google's attribution rules: "Google Maps" in Roboto at the top of the block, each
 * photo's author credited with a link, and a way to open the place on Google Maps.
 * Never placed on the Mapbox map.
 */
export function GooglePlaceSection({ place, loading, searchUrl }: Props) {
  const theme = useTheme();
  const scheme = useColorScheme();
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
      <Text
        accessibilityLabel="Google Maps"
        style={[styles.attribution, { color: scheme === 'dark' ? '#FFFFFF' : '#5E5E5E' }]}
        numberOfLines={1}
        testID="google-attribution">
        Google Maps
      </Text>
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
            const author = p.authors[0];
            return (
              <View key={p.uri} style={{ width: Math.min(Math.max(w, 120), 280) }} testID={`google-photo-${i}`}>
                <Pressable
                  onPress={() => open(p.mapsUri ?? place.mapsUri)}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={author ? `Photo by ${author.name}, open on Google Maps` : 'Open on Google Maps'}>
                  <Image source={{ uri: p.uri }} style={[styles.photo, { backgroundColor: theme.backgroundSelected }]} />
                </Pressable>
                {author ? (
                  <Pressable onPress={() => open(author.uri)} disabled={!author.uri} hitSlop={6}>
                    <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                      {author.name}
                    </ThemedText>
                  </Pressable>
                ) : null}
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
  attribution: { fontFamily: GOOGLE_ATTRIBUTION_FONT, fontSize: 14, lineHeight: 18 },
  photos: { gap: Spacing.two },
  photo: { height: PHOTO_H, width: '100%', borderRadius: Radius.control - 4 },
});
