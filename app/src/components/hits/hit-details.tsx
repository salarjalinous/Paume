import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import type { HitView } from '@/lib/hits/api';
import { HIT_SAFETY_LINE, hitPlace, levelLabel, spotsLine, timeRangeLabel } from '@/lib/hits/planner';

export type HitPhase = 'open' | 'full' | 'cancelled' | 'over';

/** Where a hit stands for this viewer. Full only matters to someone who is not in yet. */
export function hitPhase(hit: Pick<HitView, 'status' | 'startsAt' | 'durationMin' | 'spotsLeft' | 'role'>, now: Date): HitPhase {
  if (hit.status === 'cancelled') return 'cancelled';
  if (now.getTime() >= hit.startsAt.getTime() + hit.durationMin * 60_000) return 'over';
  if (hit.spotsLeft <= 0 && hit.role !== 'in' && hit.role !== 'host') return 'full';
  return 'open';
}

const PHASE_LINES: Record<Exclude<HitPhase, 'open'>, string> = {
  cancelled: 'The host cancelled this hit.',
  over: 'This hit is over.',
  full: 'This hit is full.',
};

type Props = {
  hit: HitView;
  signedIn: boolean;
  now: Date;
  busy?: boolean;
  onAnswer(answer: 'in' | 'out'): void;
  onSignIn(): void;
  onShare(): void;
  onCalendar(): void;
  onCancel(): void;
  onDirections?: () => void;
  /** Usernames the viewer can report or block from here: the host, and for players who are in, the others in. */
  reportable?: readonly string[];
  onReport?: () => void;
  /** The host takes a player out (remove_hit_player). Shown to the host only. */
  onRemove?: (username: string) => void;
};

/**
 * Who a viewer can report or block from a hit (App Store 1.2): the host for anyone signed in
 * who is not the host, and every other player in for the host and players who are in. Never
 * the viewer.
 */
export function reportableUsers(hit: Pick<HitView, 'hostUsername' | 'players' | 'role'>, me: string | null): string[] {
  const names = new Set<string>();
  if (hit.role !== 'host' && hit.hostUsername) names.add(hit.hostUsername);
  if (hit.role === 'host' || hit.role === 'in') for (const p of hit.players ?? []) names.add(p.username);
  if (me) names.delete(me);
  return [...names];
}

/** The report button's label: the name when there is one person, otherwise a choice. */
export function reportLabel(names: readonly string[]): string {
  return names.length === 1 ? `Report or block ${names[0]}` : 'Report or block a player';
}

/**
 * A hit as its link shows it (docs/specs/hits.md section 6): where and when, who hosts, the
 * spots left, and the viewer's answer. Who is in and the note appear only for the host and
 * players who are in, as the server returns them only to them.
 */
export function HitDetails({
  hit,
  signedIn,
  now,
  busy = false,
  onAnswer,
  onSignIn,
  onShare,
  onCalendar,
  onCancel,
  onDirections,
  reportable = [],
  onReport,
  onRemove,
}: Props) {
  const phase = hitPhase(hit, now);
  const level = levelLabel(hit.level);
  const member = hit.role === 'host' || hit.role === 'in';
  const place = hitPlace(hit);
  const facts = [hit.hostUsername ? `Hosted by ${hit.hostUsername}` : null, level, phase === 'open' ? spotsLine(hit.spotsLeft) : null]
    .filter(Boolean)
    .join('. ');

  return (
    <View testID="hit-details">
      <ThemedText type="title" accessibilityRole="header">
        {place}
      </ThemedText>
      {place !== hit.courtName ? (
        <ThemedText type="smallBold" testID="hit-court-row">
          {hit.courtName}
        </ThemedText>
      ) : null}
      <ThemedText type="subtitle" style={styles.when} testID="hit-when">
        {timeRangeLabel(hit.startsAt, hit.durationMin)}
      </ThemedText>
      {facts ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.facts} testID="hit-facts">
          {facts}
        </ThemedText>
      ) : null}
      {member && hit.note ? (
        <ThemedText type="small" style={styles.note} testID="hit-note">
          {hit.note}
        </ThemedText>
      ) : null}

      <View style={styles.actions}>
        {phase !== 'open' ? (
          <ThemedText type="smallBold" testID="hit-phase">
            {PHASE_LINES[phase]}
          </ThemedText>
        ) : null}

        {hit.role === 'host' ? (
          phase === 'open' ? (
            <>
              <PrimaryButton label="Share the link" onPress={onShare} testID="hit-share" />
              <TextButton label="Add to calendar" onPress={onCalendar} testID="hit-calendar" />
            </>
          ) : null
        ) : !signedIn ? (
          phase === 'open' ? (
            <>
              <PrimaryButton label="Sign in to say you're in" onPress={onSignIn} testID="hit-sign-in" />
              <ThemedText type="caption" themeColor="textSecondary">
                The host sees your username when you say you&apos;re in.
              </ThemedText>
            </>
          ) : null
        ) : hit.role === 'in' ? (
          phase === 'open' ? (
            <>
              <ThemedText type="smallBold" testID="hit-answer">
                You&apos;re in.
              </ThemedText>
              <TextButton label="Add to calendar" onPress={onCalendar} testID="hit-calendar" />
              <TextButton label="Can't make it" onPress={() => !busy && onAnswer('out')} testID="hit-out" />
            </>
          ) : null
        ) : phase === 'open' && hit.joinable ? (
          <>
            {hit.role === 'out' ? (
              <ThemedText type="small" themeColor="textSecondary" testID="hit-answer">
                You said you can&apos;t make it.
              </ThemedText>
            ) : null}
            <PrimaryButton label="I'm in" onPress={() => !busy && onAnswer('in')} testID="hit-in" />
            {hit.role !== 'out' ? (
              <TextButton label="Can't make it" onPress={() => !busy && onAnswer('out')} testID="hit-out" />
            ) : null}
            <ThemedText type="caption" themeColor="textSecondary">
              The host and other players see your username when you say you&apos;re in.
            </ThemedText>
          </>
        ) : null}
      </View>

      {member && hit.players?.length ? (
        <Section title="Who's in" testID="hit-players">
          {hit.players.map((p) => (
            <View key={p.username} style={styles.player}>
              <ThemedText type="default" testID={`hit-player-${p.username}`}>
                {p.username}
                {p.host ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {'  '}host
                  </ThemedText>
                ) : null}
              </ThemedText>
              {hit.role === 'host' && !p.host && phase !== 'over' && onRemove ? (
                <TextButton
                  label="Remove"
                  accessibilityLabel={`Remove ${p.username} from this hit`}
                  onPress={() => onRemove(p.username)}
                  testID={`hit-remove-${p.username}`}
                />
              ) : null}
            </View>
          ))}
        </Section>
      ) : null}

      <View style={styles.more}>
        {onDirections ? <TextButton label="Directions" onPress={onDirections} testID="hit-directions" /> : null}
        {hit.role === 'host' && phase === 'open' ? (
          <TextButton label="Cancel the hit" onPress={onCancel} testID="hit-cancel" />
        ) : null}
        {signedIn && reportable.length && onReport ? (
          <TextButton label={reportLabel(reportable)} onPress={onReport} testID="hit-report" />
        ) : null}
      </View>

      <ThemedText type="caption" themeColor="textSecondary" style={styles.privacy} testID="hit-privacy">
        Only people with this link can see this hit. It never appears on the court page or in friends&apos; activity.
      </ThemedText>
      <ThemedText type="caption" themeColor="textSecondary" style={styles.safety} testID="hit-safety">
        {HIT_SAFETY_LINE}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  when: { marginTop: Spacing.three },
  facts: { marginTop: Spacing.two },
  note: { marginTop: Spacing.three },
  actions: { marginTop: Spacing.five, gap: Spacing.two },
  more: { marginTop: Spacing.five },
  player: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  privacy: { marginTop: Spacing.five },
  safety: { marginTop: Spacing.two },
});
