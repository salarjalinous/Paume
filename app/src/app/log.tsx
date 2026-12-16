import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { CourtPicker } from "@/components/hits/court-picker";
import { LogSessionForm } from "@/components/logged/log-session-form";
import { ThemedText } from "@/components/themed-text";
import { TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Screen } from "@/components/ui/screen";
import { Spacing } from "@/constants/theme";
import { useCourt } from "@/hooks/use-courts";
import { useLoggedSessions } from "@/hooks/use-logged-sessions";
import { useVenues } from "@/hooks/use-venues";
import { useSession } from "@/lib/auth/session";
import { LogError } from "@/lib/logged/api";
import { canLog } from "@/lib/logged/logged";
import { venueOf } from "@/lib/venues/venues";

/**
 * "Add a court you've played" (docs/specs/logged-sessions.md), from Stadium (pick a court)
 * or a court page ("I've played here before", court given). Pick when, add a note, save.
 * No location is asked for or sent: the player's word, kept apart from check-ins, earning
 * nothing.
 */
export default function LogSessionScreen() {
  const params = useLocalSearchParams<{ courtId?: string }>();
  const [picked, setPicked] = useState<string | null>(null);
  const courtId = (params.courtId || picked) ?? null;
  const session = useSession();
  const logged = useLoggedSessions();
  const { court, loading } = useCourt(courtId);
  const venues = useVenues(court ? [court.id] : []);
  const venue = court ? venueOf(venues, court.id) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useMemo(() => new Date(), []);

  if (session === undefined) {
    return (
      <Screen underHeader>
        <ActivityIndicator accessibilityLabel="Loading" />
      </Screen>
    );
  }
  if (!session) {
    return (
      <Screen underHeader testID="log-signed-out">
        <EmptyState
          title="Add a court you've played"
          body="Sign in to build your record, including courts you played before Paume."
          action={{
            label: "Sign in",
            testID: "log-sign-in",
            onPress: () => router.push("/sign-in"),
          }}
        />
      </Screen>
    );
  }

  if (!courtId) {
    return (
      <Screen underHeader testID="log-screen">
        <CourtPicker
          yours={[]}
          onPick={(id) => setPicked(id)}
          title="Add a court you've played"
          prompt="Played somewhere before Paume, or forgot to check in? Find the court."
          idPrefix="log"
          canPick={(c) => canLog(c.access)}
        />
      </Screen>
    );
  }

  if (!court || !canLog(court.access)) {
    return (
      <Screen underHeader testID="log-screen">
        <View style={styles.block}>
          {!court && loading ? (
            <ActivityIndicator accessibilityLabel="Loading court" />
          ) : (
            <>
              <ThemedText type="default" testID="log-cannot">
                {court
                  ? "Only public, permit, pay and play, and members club courts can be added to your record."
                  : "This court is not in the public catalog."}
              </ThemedText>
              {picked ? (
                <TextButton
                  label="Pick another court"
                  onPress={() => setPicked(null)}
                />
              ) : null}
            </>
          )}
        </View>
      </Screen>
    );
  }

  async function submit(values: {
    playedOn: string | null;
    note: string | null;
  }) {
    if (!court || busy) return;
    setBusy(true);
    setError(null);
    try {
      await logged.add(court.id, values.playedOn, values.note);
      if (router.canGoBack()) router.back();
      else router.replace("/profile");
    } catch (e) {
      setError(
        e instanceof LogError
          ? e.message
          : "Could not add it. Check your connection and try again.",
      );
      setBusy(false);
    }
  }

  return (
    <Screen underHeader testID="log-screen">
      <LogSessionForm
        courtName={
          venue && venue.name !== court.name
            ? `${venue.name}, ${court.name}`
            : court.name
        }
        now={now}
        busy={busy}
        onSubmit={submit}
      />
      {error ? (
        <ThemedText type="small" style={styles.error} testID="log-error">
          {error}
        </ThemedText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.four, marginTop: Spacing.three },
  error: { marginTop: Spacing.three },
});
