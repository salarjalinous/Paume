import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { BrandFonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatStampDate } from '@/lib/checkin/stamp';

type Props = {
  username: string | null;
  isoDate: string;
  court: string;
  /** Pending check-ins are drawn in pencil until confirmed. */
  pencil?: boolean;
  animate?: boolean;
};

/**
 * The "lusi hic" stamp, after the 1789 Tennis Court Oath: a name, one court,
 * one date. The one place in the app with flourish: chalk-ruled border like a
 * baseline and service line, clay ink, set slightly askew, pressed on with a
 * short settle. Upright type only.
 */
export function LusiHicStamp({ username, isoDate, court, pencil = false, animate = true }: Props) {
  const theme = useTheme();
  const ink = pencil ? theme.drawing : theme.accent;
  const scale = useSharedValue(animate ? 1.18 : 1);
  const opacity = useSharedValue(animate ? 0 : 1);

  useEffect(() => {
    if (!animate) return;
    opacity.value = withTiming(1, { duration: 140 });
    scale.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.back(1.6)) });
  }, [animate, opacity, scale]);

  const pressed = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ rotate: '-2deg' }, { scale: scale.value }],
  }));

  const line = [username, formatStampDate(isoDate)].filter(Boolean).join(', ');
  const border = { borderColor: ink, borderStyle: pencil ? ('dashed' as const) : ('solid' as const) };
  return (
    <Animated.View
      style={[styles.outer, border, pressed]}
      accessible
      accessibilityLabel={`${username ? `${username} ` : ''}lusi hic, played here, ${formatStampDate(isoDate)}, ${court}`}
      testID="lusi-hic-stamp">
      <View style={[styles.inner, border]}>
        <Text style={[styles.motto, { color: ink }]}>lusi hic</Text>
        <View style={[styles.net, { backgroundColor: ink }]} />
        <Text style={[styles.line, { color: ink }]}>{line}</Text>
        <Text style={[styles.court, { color: ink }]} numberOfLines={2}>
          {court}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  outer: { alignSelf: 'center', borderWidth: 2, padding: 3, borderRadius: 2 },
  inner: {
    borderWidth: 1,
    borderRadius: 1,
    paddingHorizontal: 22,
    paddingVertical: 12,
    alignItems: 'center',
    minWidth: 220,
    maxWidth: 300,
  },
  motto: { fontFamily: BrandFonts.display, fontSize: 34, lineHeight: 40 },
  net: { height: 1, alignSelf: 'stretch', marginVertical: 6, opacity: 0.7 },
  line: { fontFamily: BrandFonts.displayRegular, fontSize: 17, lineHeight: 22 },
  court: { fontFamily: BrandFonts.displayRegular, fontSize: 17, lineHeight: 22, textAlign: 'center' },
});
