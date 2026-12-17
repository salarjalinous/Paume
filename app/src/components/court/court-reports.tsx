import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Section } from '@/components/ui/section';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useIsMinor } from '@/lib/age/band';
import { track } from '@/lib/analytics';
import { useSession } from '@/lib/auth/session';
import {
  conditionLine,
  deleteTip,
  myTipNote,
  postTip,
  reportCondition,
  reportTip,
  TIP_MAX,
  TIP_REPORT_REASONS,
  tipByline,
  type ClayValue,
  type CourtReports as Reports,
  type CourtTip,
  type NetsValue,
} from '@/lib/courts/reports';
import { blockUser, sheet } from '@/lib/social/api';
import { REPORT_THANKS } from '@/lib/social/rules';

type Props = {
  reports: Reports | null;
  /** Reload after the player reports, posts or deletes something. */
  onChanged: () => void;
  now?: Date;
};

const NETS: readonly { id: NetsValue; label: string }[] = [
  { id: 'up', label: 'Nets up' },
  { id: 'down', label: 'Nets down' },
];
const CLAY: readonly { id: ClayValue; label: string }[] = [
  { id: 'good', label: 'Good' },
  { id: 'wet', label: 'Wet' },
  { id: 'rough', label: 'Rough' },
];

/**
 * "From players here": one-tap condition reports and one-line tips from players with a
 * verified check-in (docs/specs/court-reports.md). Conditions read as what players say, with
 * how many and how long ago ("Nets up, say 2 players, 3 hours ago"); tips carry the author and
 * month, can be reported (and the author blocked) by anyone signed in, and deleted by the
 * author (Rules 2 and 5). Renders nothing for a court that takes no reports.
 */
export function CourtReports({ reports, onChanged, now }: Props) {
  const theme = useTheme();
  const session = useSession();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Tips are for people 18 and over (post_court_tip needs social_eligible); a teen is told plainly.
  const minor = useIsMinor();
  if (!reports) return null;

  const mine = reports.mine;
  const myTip = mine?.tip ?? null;
  const canCondition = !!mine?.conditionCheckinId;
  const canTip = !!mine?.tipCheckinId && !myTip;

  async function run(work: () => Promise<string | null>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await work());
      onChanged();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'That did not go through. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function answer(kind: 'nets' | 'clay', value: string | null) {
    if (!value || !mine?.conditionCheckinId) return;
    const id = mine.conditionCheckinId;
    void run(async () => {
      await reportCondition(id, kind, value);
      track('court_report_sent', { kind });
      return 'Thanks. Your report counts for 24 hours.';
    });
  }

  function post() {
    const body = draft.replace(/\s+/g, ' ').trim();
    if (!body || !mine?.tipCheckinId) return;
    const id = mine.tipCheckinId;
    void run(async () => {
      const { state } = await postTip(id, body);
      track('court_report_sent', { kind: 'tip' });
      setDraft('');
      return state === 'held' ? 'Saved. A moderator reviews it before anyone else sees it.' : null;
    });
  }

  function remove() {
    if (!myTip) return;
    const id = myTip.id;
    Alert.alert('Delete your tip?', 'It comes off the court page now.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run(async () => (await deleteTip(id), 'Tip deleted.')) },
    ]);
  }

  function safety(tip: CourtTip) {
    if (!session) {
      router.push({ pathname: '/sign-in', params: { next: 'court' } });
      return;
    }
    const report = () =>
      sheet('Why are you reporting this tip?', TIP_REPORT_REASONS.map((r) => r.label), undefined, (i) =>
        void run(async () => {
          await reportTip(tip.id, TIP_REPORT_REASONS[i].value);
          return REPORT_THANKS;
        }),
      );
    if (!tip.username) {
      report();
      return;
    }
    const name = tip.username;
    sheet(name, ['Report this tip', `Block ${name}`], 1, (i) => {
      if (i === 0) report();
      else
        void run(async () => {
          await blockUser(name);
          return `Blocked ${name}. You will not see each other's tips.`;
        });
    });
  }

  const conditionHint = reports.clay
    ? 'Players checked in here today can say whether the nets are up and how the clay plays. Each report counts for 24 hours.'
    : 'Players checked in here today can say whether the nets are up. Each report counts for 24 hours.';

  return (
    <Section title="From players here" gap={Spacing.two} testID="court-reports">
      {reports.conditions.map((c) => (
        <ThemedText key={c.kind} type="small" testID={`court-condition-${c.kind}`}>
          {conditionLine(c)}
        </ThemedText>
      ))}
      {!reports.conditions.length && !canCondition ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="court-conditions-empty">
          {conditionHint}
        </ThemedText>
      ) : null}
      {canCondition ? (
        <View style={styles.ask} testID="court-condition-ask">
          <ThemedText type="smallBold">You played here today. Nets up?</ThemedText>
          <ChoiceRow
            label="Nets up?"
            options={NETS}
            value={(mine?.conditions.nets as NetsValue | undefined) ?? null}
            onChange={(v) => answer('nets', v)}
            testID="court-nets"
          />
          {reports.clay ? (
            <>
              <ThemedText type="smallBold">Clay condition</ThemedText>
              <ChoiceRow
                label="Clay condition"
                options={CLAY}
                value={(mine?.conditions.clay as ClayValue | undefined) ?? null}
                onChange={(v) => answer('clay', v)}
                testID="court-clay"
              />
            </>
          ) : null}
        </View>
      ) : null}

      <View style={styles.tips}>
        {reports.tips.map((t) => (
          <View key={t.id} style={styles.tip} testID={`court-tip-${t.id}`}>
            <ThemedText>{t.body}</ThemedText>
            <View style={styles.tipFoot}>
              <ThemedText type="caption" themeColor="textSecondary" style={styles.flex}>
                {tipByline(t)}
              </ThemedText>
              <Pressable
                onPress={() => safety(t)}
                accessibilityRole="button"
                accessibilityLabel="Report this tip"
                hitSlop={8}
                style={styles.small}
                testID={`court-tip-report-${t.id}`}>
                <ThemedText type="caption" themeColor="textSecondary">
                  Report
                </ThemedText>
              </Pressable>
            </View>
          </View>
        ))}

        {myTip ? (
          <View style={styles.tip} testID="court-my-tip">
            <ThemedText>{myTip.body}</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" testID="court-my-tip-note">
              {myTipNote(myTip, now)}
            </ThemedText>
            {myTip.state !== 'removed' ? (
              <TextButton label="Delete your tip" onPress={remove} testID="court-my-tip-delete" />
            ) : null}
          </View>
        ) : null}

        {canTip && mine?.social ? (
          <View style={styles.compose} testID="court-tip-compose">
            <TextInput
              value={draft}
              onChangeText={setDraft}
              maxLength={TIP_MAX}
              placeholder="A tip for the next player, like which court has the best net"
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel="Leave a one-line tip for this court"
              returnKeyType="done"
              onSubmitEditing={post}
              style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }]}
              testID="court-tip-input"
            />
            <View style={styles.tipFoot}>
              <ThemedText type="caption" themeColor="textSecondary" style={styles.flex}>
                {`${draft.length} of ${TIP_MAX}. Shows with your username and the month.`}
              </ThemedText>
              <TextButton label="Post tip" onPress={post} testID="court-tip-post" />
            </View>
          </View>
        ) : canTip && minor ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="court-tip-gate-minor">
            Tips are for players 18 and over. Condition reports above stay open to you.
          </ThemedText>
        ) : canTip ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="court-tip-gate">
            Tips need Friends set up: a confirmed age of 18 or over and the community terms.
          </ThemedText>
        ) : null}

        {reports.tips.length || myTip || canTip ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="court-tips-note">
            Tips are players&apos; own notes from a verified check-in, not checked by Paume. Each stays up for 60 days.
          </ThemedText>
        ) : (
          <ThemedText type="caption" themeColor="textSecondary" testID="court-tips-empty">
            No tips yet. Players can leave one for a week after they check in here.
          </ThemedText>
        )}
      </View>

      {message ? (
        <ThemedText type="caption" themeColor="textSecondary" accessibilityLiveRegion="polite" testID="court-reports-message">
          {message}
        </ThemedText>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  ask: { gap: Spacing.two, marginTop: Spacing.one },
  tips: { gap: Spacing.three, marginTop: Spacing.two },
  tip: { gap: Spacing.one },
  tipFoot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  small: { minHeight: 44, justifyContent: 'center' },
  compose: { gap: Spacing.one },
  input: { minHeight: 44, borderRadius: Radius.control, paddingHorizontal: Spacing.three, fontSize: 16 },
});
