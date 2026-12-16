import { Image, type ImageSourcePropType, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';

/** Google's attribution font for the text fallback. Registered in the root layout. */
export const GOOGLE_ATTRIBUTION_FONT = 'Roboto_400Regular';

/**
 * The official Google Maps logo files, unmodified, from Google Maps Platform's attribution
 * assets (developers.google.com/maps/documentation/places/web-service/policies, "Google Maps
 * logo", Google_Maps_Attribution_Assets.zip). Not added yet: the build sandbox could not
 * download them. To add: put the non-outlined logo for light backgrounds and the one for dark
 * backgrounds in assets/images/google/ and set both entries with require(). Until then the
 * block shows Google's allowed text fallback, "Google Maps" in Roboto.
 */
export type LogoAssets = { light: ImageSourcePropType; dark: ImageSourcePropType; aspect: number } | null;
export const GOOGLE_MAPS_LOGO: LogoAssets = null;

/** Google's sizes: 16 to 19 dp tall, 10 dp clear on the left, right and top, 5 dp below. */
export const LOGO_HEIGHT = 18;
export const LOGO_CLEAR = { top: 10, side: 10, bottom: 5 } as const;
/** Text fallback: 12 to 16 sp, so Dynamic Type may grow 14 sp only to 16. */
const TEXT_SIZE = 14;

/**
 * "Google Maps" at the top of the Google block: the logo when its files are in the app,
 * otherwise the text. Never translated, never wrapped, always labeled "Google Maps".
 */
export function GoogleMapsLogo({ assets = GOOGLE_MAPS_LOGO }: { assets?: LogoAssets }) {
  const scheme = useColorScheme();
  const dark = scheme === 'dark';
  return (
    <View style={styles.clear} testID="google-attribution-box">
      {assets ? (
        <Image
          source={dark ? assets.dark : assets.light}
          accessible
          accessibilityLabel="Google Maps"
          accessibilityRole="image"
          resizeMode="contain"
          style={{ height: LOGO_HEIGHT, width: Math.round(LOGO_HEIGHT * assets.aspect) }}
          testID="google-attribution"
        />
      ) : (
        <Text
          accessibilityLabel="Google Maps"
          style={[styles.text, { color: dark ? '#FFFFFF' : '#5E5E5E' }]}
          numberOfLines={1}
          maxFontSizeMultiplier={16 / TEXT_SIZE}
          testID="google-attribution">
          Google Maps
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The block's own padding gives the top and side clear space; this keeps 5 dp below and
  // nothing else beside the logo.
  clear: { alignSelf: 'flex-start', paddingBottom: LOGO_CLEAR.bottom },
  text: { fontFamily: GOOGLE_ATTRIBUTION_FONT, fontSize: TEXT_SIZE, lineHeight: 18, letterSpacing: 0 },
});
