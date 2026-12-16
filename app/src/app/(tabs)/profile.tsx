import { Link, router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { GoalList } from '@/components/goals/goal-list';
import { NextUp } from '@/components/goals/next-up';
import { LoggedSection } from '@/components/logged/logged-section';
import { RankLater } from '@/components/ranking/rank-later';
import { SurfacesToPlay } from '@/components/illustrations/drawings';
import { SavedSections } from '@/components/saved/saved-sections';
import { ThemedText } from '@/components/themed-text';
import { UpcomingHits } from '@/components/hits/upcoming-hits';
import { EmptyState } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { TextButton } from '@/components/ui/button';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import { useHitLogs } from '@/hooks/use-hit-logs';
import { useLoggedSessions } from '@/hooks/use-logged-sessions';
import { useSavedCourts } from '@/hooks/use-saved-courts';
import { useTheme } from '@/hooks/use-theme';
import { useProfile } from '@/lib/auth/profile';
import { useSession } from '@/lib/auth/session';
import { FAMILY_LABELS, stadiumLine, surfaceCourtCounts, surfacesLine } from '@/lib/checkin/describe';
import { buildStadium, useMyRecord } from '@/lib/checkin/mine';
import { LUSI_HIC_GLOSS } from '@/lib/checkin/stamp';
import { markerSurface } from '@/lib/courts/geojson';
import { isVisibleCourt, type CourtSurface, type SurfaceFamily } from '@/lib/courts/types';
import { memberSinceLabel } from '@/lib/dates';
import { computeGoals } from '@/lib/goals/goals';
import { partnerLine, partnerStats } from '@/lib/hitlog/hitlog';
import { courtsPlayedLine, loggedPlaces } from '@/lib/logged/logged';
import {
  checkinsHref,
  courtHref,
  friendInviteHref,
  logSessionHref,
  openRank,
  passportHref,
  pointsHref,
  shareStampHref,
  yearReviewHref,
} from '@/lib/navigation';
import { passportPages, passportSummary } from '@/lib/passport/passport';
import { stampShareParams, stampShareProps } from '@/lib/share/stamp';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';
import { rankLaterCourts } from '@/lib/ranking/rank-later';
import { setAsideForLater } from '@/lib/ranking/set-aside';
import { useMyRanking } from '@/lib/ranking/use-my-ranking';
import { useSetAside } from '@/lib/ranking/use-set-aside';
import { streakWeeks } from '@/lib/streak/weekly';

const TILE_SURFACE: Record<SurfaceFamily, CourtSurface> = {
  clay: 'clay',
  hard: 'hard',
  grass: 'grass',
  carpet: 'carpet',
};
const TILE_ORDER: SurfaceFamily[] = ['clay', 'hard', 'grass', 'carpet'];

/**
 * Stadium (docs/specs/ui-build.md): your figures, the surfaces you have played drawn as
 * courts, your ranked list, your courts by how often you play them, the courts you want to
 * play and your favorites (docs/specs/saved-courts.md), NYC goals, the Court Passport, and a link
 * to every check-in. Hit log figures ("Played with", doubles) and the year in review come from the
 * player's own private hit log and check-ins (docs/specs/hit-log.md).
 * Courts played without a check-in can be logged (docs/specs/logged-sessions.md): they join
 * the courts figure ("12 checked in, 5 logged") and their own section with a plain outline
 * stamp, and never touch the streak, points, goals, surfaces or boroughs, which stay on
 * verified check-ins.
 * Before the first check-in, "Next up" names a court to play this week and how check-in works. Only you see this page, and only while signed in: every personal section is
 * gated on the session, so nothing from the last account stays after sign-out.
 */
export default function ProfileScreen() {
  const now = useMemo(() => new Date(), []);
  useRefreshOnFocus(['checkins', 'profile', 'ranking', 'saved', 'logged', 'hitlog']);
  const session = useSession();
  const record = useMyRecord();
  const { profile: loadedProfile } = useProfile();
  const signedIn = !!session && !!loadedProfile;
  const profile = signedIn ? loadedProfile : null;
  const checkins = signedIn && record.mode === 'mine' ? record.checkins : [];
  const verified = checkins.filter((c) => c.status === 'verified');
  const stadium = buildStadium(checkins);
  // NYC goals from verified check-ins only, computed on the phone and shown to nobody else.
  const goals = computeGoals(checkins, now);
  const firstTime = signedIn && record.mode === 'mine' && !checkins.length && !record.error;
  const weeks = streakWeeks(
    verified.map((c) => c.checkedInAt),
    now,
  );
  const points = record.mode === 'mine' ? record.points : 0;
  const theme = useTheme();
  const counts = surfaceCourtCounts(stadium.favorites);
  const myRanking = useMyRanking();
  const ranking = signedIn && myRanking ? myRanking : [];
  const topIds = ranking.slice(0, 5);
  // Rank later: verified check-ins not on the list yet (only once the list has loaded, so a
  // ranked court never flashes up as unranked). Only courts still listed publicly.
  const setAside = useSetAside();
  const laterCandidates = signedIn && myRanking ? rankLaterCourts(checkins, ranking, setAside, () => true, 10) : [];
  const rankedCourts = useCourts([...topIds, ...laterCandidates.map((c) => c.courtId)]);
  const rankLater = signedIn && myRanking
    ? rankLaterCourts(checkins, ranking, setAside, (id) => {
        const c = rankedCourts.get(id);
        return !!c && isVisibleCourt(c);
      })
    : [];
  const saved = useSavedCourts();
  const logged = useLoggedSessions();
  // Hit log figures (docs/specs/hit-log.md): friends tagged and doubles, from the player's own
  // logs on verified check-ins. Private, no points.
  const hitLogs = useHitLogs();
  const partners = partnerStats(signedIn ? hitLogs.logs : [], verified);
  const passport = passportSummary(passportPages(verified));
  const latestYear = verified[0] ? Number(verified[0].playedOn.slice(0, 4)) : null;
  // Logged courts not since checked in at (a check-in at the court or its venue supersedes them).
  const logPlaces = loggedPlaces(signedIn ? logged.sessions : [], checkins);
  const courtsPlayed = stadium.courts + logPlaces.length;
  // The newest confirmed check-in: its stamp is the one Stadium offers to share.
  const lastStamp = verified[0]
    ? stampShareProps({ username: profile?.username ?? null, ...verified[0] })
    : null;

  return (
    <Screen
      testID="profile-screen"
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Settings"
          hitSlop={12}
          style={styles.gear}
          testID="profile-settings"
          onPress={() => router.push('/account')}>
          <Icon name="gearshape" size={20} />
        </Pressable>
      }>
      {profile ? (
        <View testID="profile-header">
          {profile.username ? (
            <ThemedText type="title" accessibilityRole="header">
              {`${profile.username}'s Stadium`}
            </ThemedText>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Opens username setup"
              testID="profile-choose-username"
              onPress={() => router.push({ pathname: '/choose-username', params: { next: 'profile' } })}>
              <ThemedText type="title" themeColor="accent">
                Choose a username
              </ThemedText>
            </Pressable>
          )}
          <ThemedText type="small" themeColor="textSecondary">
            lusi hic since {memberSinceLabel(profile.memberSince)} ({LUSI_HIC_GLOSS})
          </ThemedText>
        </View>
      ) : (
        <View testID="profile-signed-out">
          <ThemedText type="title" accessibilityRole="header">
            Stadium
          </ThemedText>
          <View style={styles.emptyTop}>
            <EmptyState
              art={<SurfacesToPlay />}
              title="Every court you play"
              body="Sign in and each check-in fills this page: the courts, boroughs and surfaces you have played, and your weekly streak."
              action={{
                label: 'Sign in',
                testID: 'profile-sign-in',
                onPress: () => router.push({ pathname: '/sign-in', params: { next: 'profile' } }),
              }}
            />
          </View>
        </View>
      )}

      {signedIn && courtsPlayed ? (
        <View style={styles.figures} testID="profile-figures">
          <Figure n={courtsPlayed} label={courtsPlayed === 1 ? 'court' : 'courts'} />
          <Figure n={stadium.boroughs.length} label={stadium.boroughs.length === 1 ? 'borough' : 'boroughs'} />
          <Figure n={weeks} label="week streak" color={theme.accent} />
        </View>
      ) : null}
      {signedIn && logPlaces.length ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.stats} testID="profile-courts-split">
          {`Courts played: ${courtsPlayedLine(stadium.courts, logPlaces.length)}`}
        </ThemedText>
      ) : null}
      {signedIn ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.stats} testID="profile-stats">
          {weeks}-week streak, {verified.length} {verified.length === 1 ? 'check-in' : 'check-ins'},{' '}
          {points.toLocaleString('en-US')} points
        </ThemedText>
      ) : null}
      {signedIn && (partners.playedWith || partners.doubles) ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="profile-partners">
          {partnerLine(partners.playedWith, partners.doubles)}
        </ThemedText>
      ) : null}
      {signedIn ? (
        <View style={styles.links}>
          <TextButton label="How points work" onPress={() => router.push(pointsHref)} testID="profile-points-help" />
          {lastStamp ? (
            <TextButton
              label="Share your last stamp"
              onPress={() => router.push(shareStampHref(stampShareParams(lastStamp)))}
              testID="profile-share-stamp"
            />
          ) : null}
          <TextButton label="Invite a friend" onPress={() => router.push(friendInviteHref)} testID="profile-invite" />
          {latestYear ? (
            <TextButton
              label={`Your ${latestYear}`}
              accessibilityLabel={`Your ${latestYear} in review`}
              onPress={() => router.push(yearReviewHref(latestYear))}
              testID="profile-year"
            />
          ) : null}
          {!firstTime && !logPlaces.length ? (
            <TextButton
              label="Add a court you've played"
              onPress={() => router.push(logSessionHref())}
              testID="profile-log-session"
            />
          ) : null}
        </View>
      ) : null}
      {signedIn && record.mode === 'mine' && record.error ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Could not load your record: {record.error}
        </ThemedText>
      ) : null}
      {firstTime ? (
        <View style={styles.emptyTop}>
          <EmptyState
            testID="profile-empty"
            art={<SurfacesToPlay />}
            body="No check-ins yet. Your first one starts your Stadium, your streak, and your list of courts. Played somewhere before Paume? Add it to your record."
            action={{
              label: "Add a court you've played",
              testID: 'profile-empty-log',
              onPress: () => router.push(logSessionHref()),
            }}
          />
        </View>
      ) : null}
      {/* A brand new player gets a first step: a court open this week and how check-in works. */}
      {firstTime ? <NextUp /> : null}

      <UpcomingHits signedIn={signedIn} />

      {stadium.courts ? (
        <Section title="Surfaces played" testID="profile-stadium">
          <View style={styles.tiles}>
            {TILE_ORDER.map((fam) => {
              const n = counts[fam];
              return (
                <View
                  key={fam}
                  style={styles.tile}
                  accessible
                  accessibilityLabel={`${FAMILY_LABELS[fam]}: ${n ? `${n} ${n === 1 ? 'court' : 'courts'}` : 'not yet'}`}>
                  <View style={styles.tileArt}>
                    <CourtGlyph surface={TILE_SURFACE[fam]} size="row" faint={n === 0} />
                  </View>
                  <ThemedText type="smallBold">{FAMILY_LABELS[fam]}</ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {n ? `${n} ${n === 1 ? 'court' : 'courts'}` : 'Not yet'}
                  </ThemedText>
                </View>
              );
            })}
          </View>
          <ThemedText type="caption" themeColor="textSecondary" style={{ marginTop: Spacing.two }}>
            {stadiumLine(stadium)}. {surfacesLine(stadium.surfaces)}
          </ThemedText>
        </Section>
      ) : null}

      {signedIn && record.mode === 'mine' && !record.error ? <GoalList goals={goals} /> : null}
      {signedIn && record.mode === 'mine' && !record.error ? (
        <Section title="Court Passport" seeAll={passportHref} testID="profile-passport">
          <Pressable
            accessibilityRole="link"
            accessibilityHint="Opens your NYC Court Passport"
            onPress={() => router.push(passportHref)}
            testID="profile-passport-open">
            <ThemedText type="small">{passport}</ThemedText>
          </Pressable>
        </Section>
      ) : null}

      {ranking.length ? (
        <Section title="Your top courts" testID="profile-ranking">
          {topIds.map((id, i) => (
            <Link key={id} href={courtHref(id)} asChild>
              <Pressable
                accessibilityRole="link"
                testID={`profile-ranking-${id}`}
                style={StyleSheet.flatten([styles.rankRow, { borderBottomColor: theme.rule }])}>
                <ThemedText style={[styles.rankNum, { color: theme.textSecondary }]}>{i + 1}</ThemedText>
                <ThemedText type="small" style={styles.flex} numberOfLines={1}>
                  {rankedCourts.get(id)?.name ?? 'A court you played'}
                </ThemedText>
                <Icon name="chevron.right" size={14} />
              </Pressable>
            </Link>
          ))}
        </Section>
      ) : null}

      <RankLater courts={rankLater} onRank={openRank} onSetAside={(id) => void setAsideForLater(id)} now={now} />

      {stadium.favorites.length ? (
        <Section
          title="Your courts"
          seeAll={checkinsHref}
          note="Only you see where you play. Friends see a court only after a delay, and never one you mute."
          testID="profile-courts">
          <View style={styles.rows}>
            {stadium.favorites.slice(0, 5).map((f) => (
              <LinkRow
                key={f.courtId}
                href={courtHref(f.courtId)}
                surface={markerSurface(f.surfaces)}
                title={f.courtName}
                subtitle={`${f.times} ${f.times === 1 ? 'time' : 'times'}`}
              />
            ))}
          </View>
        </Section>
      ) : null}

      {logPlaces.length ? <LoggedSection places={logPlaces} onRemove={(ids) => void logged.remove(ids)} /> : null}

      {signedIn ? <SavedSections saved={saved} /> : null}
    </Screen>
  );
}

function Figure({ n, label, color }: { n: number; label: string; color?: string }) {
  return (
    <View style={styles.figure}>
      <ThemedText style={[styles.figureN, color ? { color } : null]}>{n}</ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  gear: { padding: Spacing.one },
  flex: { flex: 1 },
  figures: { flexDirection: 'row', gap: Spacing.three, marginTop: Spacing.four },
  figure: { flex: 1 },
  figureN: { fontFamily: BrandFonts.display, fontSize: 36, lineHeight: 40 },
  tiles: { flexDirection: 'row', gap: Spacing.three },
  tile: { flex: 1, alignItems: 'flex-start', gap: Spacing.one },
  tileArt: { marginBottom: Spacing.two },
  emptyTop: { marginTop: Spacing.five },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rankNum: { width: 18, fontFamily: BrandFonts.display, fontSize: 18 },
  stats: { marginTop: Spacing.two },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four },
  rows: { gap: Spacing.three },
});
