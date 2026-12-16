import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatStampDate } from '@/lib/checkin/stamp';
import { courtHref } from '@/lib/navigation';
import type { PassportStamp as Stamp } from '@/lib/passport/passport';

/**
 * One passport stamp: the place and the first day it was played, in the clay ink of the
 * "lusi hic" stamp, set a little askew as a real stamp lands. Taps through to the court.
 */
export function PassportStamp({ stamp, index }: { stamp: Stamp; index: number }) {
  const theme = useTheme();
  // A small, fixed tilt per position, so the page looks stamped by hand and never shifts.
  const tilt = [-3, 2, -1, 3, -2, 1][index % 6];
  return (
    <Link href={courtHref(stamp.courtId)} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${stamp.name}, first played ${formatStampDate(stamp.firstOn)}${stamp.days > 1 ? `, ${stamp.days} days` : ''}`}
        style={styles.slot}
        testID={`passport-stamp-${stamp.key}`}>
        <View style={[styles.stamp, { borderColor: theme.accent, transform: [{ rotate: `${tilt}deg` }] }]}>
          <Text style={[styles.name, { color: theme.accent }]} numberOfLines={3}>
            {stamp.name}
          </Text>
          <View style={[styles.net, { backgroundColor: theme.accent }]} />
          <Text style={[styles.date, { color: theme.accent }]}>{formatStampDate(stamp.firstOn)}</Text>
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  slot: { width: '33.33%', padding: Spacing.two },
  stamp: {
    borderWidth: 1.5,
    borderRadius: 2,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 88,
    justifyContent: 'center',
  },
  name: { fontFamily: BrandFonts.displayRegular, fontSize: 14, lineHeight: 17, textAlign: 'center' },
  net: { height: 1, alignSelf: 'stretch', marginHorizontal: Spacing.two },
  date: { fontFamily: BrandFonts.ui, fontSize: 11, lineHeight: 14, textAlign: 'center' },
});
