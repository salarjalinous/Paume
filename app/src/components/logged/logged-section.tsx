import { Link, router } from "expo-router";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { LoggedStamp } from "@/components/logged/logged-stamp";
import { ThemedText } from "@/components/themed-text";
import { TextButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Section } from "@/components/ui/section";
import { Spacing } from "@/constants/theme";
import {
  LOGGED_CAPTION,
  loggedWhen,
  type LoggedPlace,
} from "@/lib/logged/logged";
import { courtHref, logSessionHref } from "@/lib/navigation";

/** Rows shown in Stadium. */
const MAX_ROWS = 20;

/**
 * Stadium's logged courts (docs/specs/logged-sessions.md): courts the player says they played
 * before Paume, or without checking in. Each row carries a plain outline stamp instead of the
 * ink stamp and the words "Logged, not checked in". A court the player has since checked in at
 * is not listed here: it shows under "Your courts". Only the player sees this section.
 */
export function LoggedSection({
  places,
  onRemove,
}: {
  places: readonly LoggedPlace[];
  onRemove: (ids: readonly string[]) => void;
}) {
  const confirmRemove = (p: LoggedPlace) =>
    Alert.alert(
      `Remove ${p.courtName}?`,
      "It comes off your Stadium record. Your check-ins are not touched.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => onRemove(p.ids),
        },
      ],
    );

  return (
    <Section
      title="Logged courts"
      note="Only you see these. Logged courts earn no points and do not count toward your streak or goals."
      testID="stadium-logged"
    >
      <View style={styles.rows}>
        {places.slice(0, MAX_ROWS).map((p) => (
          <View key={p.key} style={styles.item}>
            <Link href={courtHref(p.courtId)} asChild>
              <Pressable
                style={styles.row}
                accessibilityRole="link"
                accessibilityLabel={`${p.courtName}. ${LOGGED_CAPTION}, ${loggedWhen(p.playedOn).toLowerCase()}`}
                testID={`stadium-logged-${p.courtId}`}
              >
                <LoggedStamp testID={`stadium-logged-stamp-${p.courtId}`} />
                <View style={styles.text}>
                  <ThemedText type="courtNameSmall" numberOfLines={2}>
                    {p.courtName}
                  </ThemedText>
                  <ThemedText
                    type="caption"
                    themeColor="textSecondary"
                    numberOfLines={1}
                  >
                    {`${LOGGED_CAPTION} · ${loggedWhen(p.playedOn)}`}
                  </ThemedText>
                  {p.note ? (
                    <ThemedText
                      type="caption"
                      themeColor="textSecondary"
                      numberOfLines={1}
                    >
                      {p.note}
                    </ThemedText>
                  ) : null}
                </View>
                <Icon name="chevron.right" size={14} />
              </Pressable>
            </Link>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${p.courtName} from your logged courts`}
              hitSlop={8}
              onPress={() => confirmRemove(p)}
              testID={`stadium-logged-remove-${p.courtId}`}
            >
              <ThemedText type="link" themeColor="textSecondary">
                Remove
              </ThemedText>
            </Pressable>
          </View>
        ))}
      </View>
      {places.length > MAX_ROWS ? (
        <ThemedText
          type="caption"
          themeColor="textSecondary"
          style={styles.more}
          testID="stadium-logged-more"
        >
          {`And ${places.length - MAX_ROWS} more logged ${places.length - MAX_ROWS === 1 ? "court" : "courts"}`}
        </ThemedText>
      ) : null}
      <TextButton
        label="Add a court you've played"
        onPress={() => router.push(logSessionHref())}
        testID="stadium-logged-add"
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.four },
  item: { gap: Spacing.one },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    minHeight: 52,
  },
  text: { flex: 1, gap: Spacing.half },
  more: { marginTop: Spacing.three },
});
