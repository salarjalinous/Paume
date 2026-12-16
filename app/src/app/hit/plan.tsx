import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Share, StyleSheet, View } from 'react-native';

import { CourtPicker } from '@/components/hits/court-picker';
import { PlanHitForm, type PlanValues } from '@/components/hits/plan-hit-form';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useCourt } from '@/hooks/use-courts';
import { useVenues } from '@/hooks/use-venues';
import { track } from '@/lib/analytics';
import { useSession } from '@/lib/auth/session';
import { buildStadium, useMyRecord } from '@/lib/checkin/mine';
import { createHit, HitError, loadPlanFacts } from '@/lib/hits/api';
import { shareMessage, type PlanCourtFacts } from '@/lib/hits/planner';
import { hitHref } from '@/lib/hits/routes';
import { useSocialGate } from '@/lib/social/api';
import { venueOf } from '@/lib/venues/venues';

const GATE_COPY = {
  needs_username: { body: 'Choose a username first. It is what players see on your invite.', label: 'Choose a username', to: '/choose-username' },
  // Age and terms are one screen (friends/gate.tsx), opened here by the first hit.
  needs_age: { body: 'Hits are for players 18 and over who agree to the community terms. One step first.', label: 'Continue', to: '/friends/gate' },
  needs_terms: { body: 'Hits are for players 18 and over who agree to the community terms. One step first.', label: 'Continue', to: '/friends/gate' },
} as const;

/**
 * Plan a hit (docs/specs/hits.md section 6): pick a court (when opened from Home), a day and
 * a time, then share the link through the system share sheet. Opens the hit's own screen
 * afterwards, with Add to calendar and Share again.
 */
export default function PlanHitScreen() {
  const params = useLocalSearchParams<{ courtId?: string }>();
  const [picked, setPicked] = useState<string | null>(null);
  const courtId = (params.courtId || picked) ?? null;
  const session = useSession();
  const { gate } = useSocialGate();
  const record = useMyRecord();
  const { court, loading } = useCourt(courtId);
  const venues = useVenues(court ? [court.id] : []);
  const venue = court ? venueOf(venues, court.id) : null;
  const [facts, setFacts] = useState<{ id: string; facts: PlanCourtFacts | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useMemo(() => new Date(), []);

  useEffect(() => {
    if (!courtId) return;
    let live = true;
    loadPlanFacts(courtId).then(
      (f) => live && setFacts({ id: courtId, facts: f }),
      () => live && setFacts({ id: courtId, facts: null }),
    );
    return () => {
      live = false;
    };
  }, [courtId]);

  async function submit(values: PlanValues) {
    if (!court || busy) return;
    setBusy(true);
    try {
      const code = await createHit({ courtId: court.id, ...values });
      const courtName = court.name;
      const venueName = venue?.name ?? null;
      router.replace(hitHref(code));
      Share.share({ message: shareMessage({ code, courtName, venueName, ...values }) }).then(
        (r) => track('hit_shared', { from: 'planner', completed: r.action === Share.sharedAction }),
        () => undefined,
      );
    } catch (e) {
      Alert.alert('The hit was not planned', e instanceof HitError || e instanceof Error ? e.message : undefined);
      setBusy(false);
    }
  }

  if (session === undefined) {
    return (
      <Screen underHeader>
        <ActivityIndicator accessibilityLabel="Loading" />
      </Screen>
    );
  }
  if (!session) {
    return (
      <Screen underHeader testID="plan-signed-out">
        <EmptyState
          title="Plan a hit"
          body="Sign in to pick a court and a time, and send the link to who you want to play with."
          action={{ label: 'Sign in', testID: 'plan-sign-in', onPress: () => router.push('/sign-in') }}
        />
      </Screen>
    );
  }
  if (gate && gate !== 'ready') {
    const copy = gate in GATE_COPY ? GATE_COPY[gate as keyof typeof GATE_COPY] : null;
    return (
      <Screen underHeader testID="plan-gate">
        <EmptyState
          title="Plan a hit"
          body={copy?.body ?? 'Hits are for players 18 and over with an account in good standing.'}
          action={copy ? { label: copy.label, onPress: () => router.push(copy.to as never) } : undefined}
        />
      </Screen>
    );
  }

  if (!courtId) {
    const yours = record.mode === 'mine' ? buildStadium(record.checkins).favorites : [];
    return (
      <Screen underHeader testID="plan-screen">
        <CourtPicker yours={yours} onPick={(id) => setPicked(id)} />
      </Screen>
    );
  }

  if (!court) {
    return (
      <Screen underHeader testID="plan-screen">
        <View style={styles.block}>
          {loading ? (
            <ActivityIndicator accessibilityLabel="Loading court" />
          ) : (
            <>
              <ThemedText type="default">This court is not in the public catalog.</ThemedText>
              {picked ? <TextButton label="Pick another court" onPress={() => setPicked(null)} /> : null}
            </>
          )}
        </View>
      </Screen>
    );
  }

  return (
    <Screen underHeader testID="plan-screen">
      <PlanHitForm
        courtName={venue && venue.name !== court.name ? `${venue.name}, ${court.name}` : court.name}
        facts={facts?.id === court.id ? facts.facts : null}
        now={now}
        busy={busy}
        onSubmit={submit}
      />
      {picked ? (
        <View style={styles.block}>
          <TextButton label="Pick another court" onPress={() => setPicked(null)} testID="plan-change-court" />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.three, marginTop: Spacing.three },
});
