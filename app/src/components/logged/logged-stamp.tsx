import { StyleSheet, Text, View } from "react-native";

import { BrandFonts } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * The mark of a logged court: a plain outline in place of the ink "lusi hic" stamp. Upright,
 * one thin line in the quiet text color, no clay ink and no press animation, because nothing
 * here was checked in (docs/specs/logged-sessions.md). Decorative: rows say "Logged, not
 * checked in" in words.
 */
export function LoggedStamp({ testID }: { testID?: string }) {
  const theme = useTheme();
  return (
    <View
      style={[styles.box, { borderColor: theme.drawing }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <Text style={[styles.word, { color: theme.textSecondary }]}>logged</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderRadius: 1,
    width: 56,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  word: { fontFamily: BrandFonts.displayRegular, fontSize: 14, lineHeight: 18 },
});
