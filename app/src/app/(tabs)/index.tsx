import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CourtsMap, hasMapboxToken, type CameraTarget } from '@/components/courts-map';
import { guidesHref } from '@/components/guides/guide-links';
import { Sketch } from '@/components/illustrations/sketch';
import { CourtSheet } from '@/components/map/court-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TextButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { LinkRow } from '@/components/ui/link-row';
import { BottomTabInset, BrandFonts, Radius, Spacing, TopTabInset } from '@/constants/theme';
import { useCourtSearch } from '@/hooks/use-court-search';
import { useCourtSummary } from '@/hooks/use-court-summary';
import { useFindCourts } from '@/hooks/use-find-courts';
import { useMapCenter } from '@/hooks/use-map-center';
import { useMapCourts } from '@/hooks/use-map-courts';
import { useVenues } from '@/hooks/use-venues';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { CATALOG_CREDIT, courtListOpenLine, courtSourceLabel, courtSubtitle } from '@/lib/courts/describe';
import { applyCourtFilters, FILTERS, filtersFromParam, toggleFilter, type CourtFilter } from '@/lib/courts/filters';
import { nothingNearbyLine } from '@/lib/courts/find';
import { markerSurface } from '@/lib/courts/geojson';
import { mergeSuggestions, searchPlace } from '@/lib/courts/search';
import { loadCourtSummary } from '@/lib/courts/summary-api';
import type { Court, LatLng } from '@/lib/courts/types';
import { withDistanceFrom, type Viewport } from '@/lib/courts/viewport';
import { collapseByVenue, listName, venueOf, venueSeasonLine } from '@/lib/venues/venues';
import { distanceMeters } from '@/lib/geo/distance';
import { formatDistance } from '@/lib/geo/format';
import { openCheckin } from '@/lib/navigation';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';

type Mode = 'map' | 'list';

/** Zoom for the first view near the player, and for a court picked from search. */
const NEAR_ZOOM = 13;
const CITY_ZOOM = 11;
const COURT_ZOOM = 15;
/** Search results in list mode. */
const MAX_LIST_RESULTS = 50;

/**
 * Map: find courts (docs/specs/ui-build.md, Map). The map loads courts wherever it is
 * looking: pan to Manhattan and Manhattan's courts appear once the map is still. Filters
 * ask the server (find_courts) for matches within 10 km of where the map or list is
 * looking, so they never miss a court that simply was not loaded; with none nearby the
 * list names the nearest match. The search box finds any court in the catalog, by name
 * (typos allowed), borough, address, or a neighborhood ("Park Slope", "LES"), and picking
 * one flies there and opens its sheet. Tapping a court opens its sheet with the
 * players' score; the sheet leads to the court page. Works signed out and without
 * location (falls back to New York). Opening the app never shows the location prompt:
 * a one-line primer explains why first, and only its "Use my location" asks.
 */
export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const router = useRouter();
  // Native tabs stay mounted: coming back to the map re-reads location and the selected court.
  useRefreshOnFocus(['location', 'court-summary']);
  const { center, origin, loading, permission, request } = useMapCenter();
  const [primerDismissed, setPrimerDismissed] = useState(false);
  // The list starts below the search bar, filters, notes and primer, however tall they get.
  const [topHeight, setTopHeight] = useState(0);
  const map = useMapCourts(center);
  const [mode, setMode] = useState<Mode>(hasMapboxToken ? 'map' : 'list');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [filters, setFilters] = useState<ReadonlySet<CourtFilter>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewCenter, setViewCenter] = useState<LatLng | null>(null);
  const [camera, setCamera] = useState<CameraTarget>({ center, zoom: NEAR_ZOOM, key: 0 });
  const input = useRef<ComponentRef<typeof TextInput>>(null);

  // Opened from another screen with a view and filters (Home's "See all on the map": the
  // list with Open today on). `k` changes on every tap, so a second tap applies them again.
  const params = useLocalSearchParams<{ view?: string; filter?: string; k?: string }>();
  const paramKey = params.view || params.filter ? `${params.view}|${params.filter}|${params.k}` : null;
  const [seenParams, setSeenParams] = useState<string | null>(null);
  if (paramKey && paramKey !== seenParams) {
    setSeenParams(paramKey);
    if (params.view === 'list') setMode('list');
    if (params.filter !== undefined) setFilters(filtersFromParam(params.filter));
  }

  // Move the camera once the first search knows where the courts are (near the player,
  // or New York when there are none nearby), and again if the player's position arrives.
  const { focus, scope } = map;
  const [seenFocus, setSeenFocus] = useState<LatLng | null>(null);
  if (focus && focus !== seenFocus) {
    setSeenFocus(focus);
    setCamera((c) => ({ center: focus, zoom: scope === 'city' ? CITY_ZOOM : NEAR_ZOOM, key: c.key + 1 }));
  }

  const { onViewport: mapOnViewport } = map;
  const onViewport = useCallback(
    (v: Viewport) => {
      setViewCenter(v.center);
      mapOnViewport(v);
    },
    [mapOnViewport],
  );

  // Lists are ordered from where the map is looking; distances are from the player.
  const ref = viewCenter ?? focus ?? center;
  const sorted = useMemo(() => withDistanceFrom(map.courts, ref), [map.courts, ref]);
  const filtersOn = filters.size > 0;
  // With a filter on, the server answers for 10 km around the view (find_courts); until it
  // does, the loaded courts that match show.
  const found = useFindCourts(ref, filters, filtersOn);
  const serverMatches = filtersOn && !found.loading ? found.result : null;
  const filtered = useMemo(() => {
    const local = applyCourtFilters(sorted, filters, '');
    if (!serverMatches) return local;
    if (serverMatches.beyond) return withDistanceFrom(serverMatches.courts, ref);
    const ids = new Set(serverMatches.courts.map((c) => c.id));
    return withDistanceFrom([...serverMatches.courts, ...local.filter((c) => !ids.has(c.id))], ref);
  }, [sorted, filters, serverMatches, ref]);
  const nothingNear = nothingNearbyLine(serverMatches, formatDistance, filtersOn);
  const search = useCourtSearch(query, ref);
  // Only this query's server answer leads the list; while it loads, loaded matches show.
  const suggestions = useMemo(
    () =>
      mergeSuggestions(sorted, search.searching ? [] : search.courts, query, mode === 'list' ? MAX_LIST_RESULTS : undefined),
    [sorted, search.searching, search.courts, query, mode],
  );
  const searching = query.trim().length > 0;
  const place = searching ? searchPlace(suggestions) : null;
  // Lists and suggestions show one entry per venue (a Parks site and its bubble are one place).
  const venues = useVenues([
    ...map.courts.map((c) => c.id),
    ...search.courts.map((c) => c.id),
    ...(serverMatches?.courts ?? []).map((c) => c.id),
  ]);
  const entries = useMemo(() => collapseByVenue(suggestions, venues), [suggestions, venues]);
  const rowTitle = (c: Court) => listName(c, venues);
  const rowSubtitle = (c: Court) =>
    [courtSubtitle(c, distanceTo(c)), venueSeasonLine(venueOf(venues, c.id))].filter(Boolean).join('. ');

  const selectedCourt = selectedId ? (map.courts.find((c) => c.id === selectedId) ?? null) : null;
  const summary = useCourtSummary(selectedId, loadCourtSummary);
  const distanceTo = (c: Court) => (origin === 'device' ? formatDistance(distanceMeters(center, c.location)) : null);
  const open = (id: string) => router.push({ pathname: '/court/[id]', params: { id } });

  const pick = (court: Court) => {
    Keyboard.dismiss();
    setQuery('');
    map.add([court]);
    if (mode === 'map' && hasMapboxToken) {
      setSelectedId(court.id);
      setCamera((c) => ({ center: court.location, zoom: COURT_ZOOM, key: c.key + 1 }));
    } else {
      open(court.id);
    }
  };

  const recenter = () => {
    setSelectedId(null);
    setCamera((c) => ({ center, zoom: NEAR_ZOOM, key: c.key + 1 }));
  };

  if (loading) {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  const showMap = mode === 'map' && hasMapboxToken;
  const notes = [
    // Builds without a backend show a few example courts; say so plainly.
    map.source === 'sample' ? 'Example courts in this preview build, not the live catalog' : null,
    scope === 'city' && origin === 'device' ? 'No courts mapped near you yet. Showing New York' : null,
    mode === 'map' && !hasMapboxToken ? 'The map needs the development build. Showing the list' : null,
  ].filter(Boolean);
  const bottom = insets.bottom + BottomTabInset;
  const listData: Court[] = searching ? entries : collapseByVenue(filtered, venues);

  const status = nothingNear && serverMatches?.beyond ? (
    <Pressable
      onPress={() => pick(serverMatches.courts[0])}
      accessibilityRole="button"
      accessibilityHint="Shows the nearest match"
      style={[styles.status, { backgroundColor: theme.background }]}
      testID="map-status-nothing-near">
      <ThemedText type="caption" themeColor="textSecondary">
        {nothingNear}
      </ThemedText>
    </Pressable>
  ) : map.error ? (
    <View style={[styles.status, { backgroundColor: theme.background }]} testID="map-status-error">
      <ThemedText type="caption" themeColor="textSecondary">
        Could not load courts here
      </ThemedText>
      <TextButton label="Try again" onPress={map.reload} testID="map-retry" />
    </View>
  ) : map.loading ? (
    <View style={[styles.status, { backgroundColor: theme.background }]} testID="map-status-loading">
      <ActivityIndicator size="small" />
      <ThemedText type="caption" themeColor="textSecondary">
        Loading courts here
      </ThemedText>
    </View>
  ) : map.tooWide ? (
    <View style={[styles.status, { backgroundColor: theme.background }]} testID="map-status-zoom">
      <ThemedText type="caption" themeColor="textSecondary">
        Zoom in to see every court here
      </ThemedText>
    </View>
  ) : null;

  return (
    <ThemedView style={styles.container} testID="explore-screen">
      {showMap ? (
        <CourtsMap
          camera={camera}
          showUser={origin === 'device'}
          courts={filtered}
          venues={venues}
          selectedId={selectedId}
          onSelectCourt={(id) => {
            Keyboard.dismiss();
            setSelectedId(id);
          }}
          onPressMap={() => {
            Keyboard.dismiss();
            setSelectedId(null);
          }}
          onViewport={onViewport}
        />
      ) : (
        <FlatList
          style={{ backgroundColor: theme.background }}
          contentContainerStyle={[
            styles.list,
            { paddingTop: Math.max(insets.top + 150, topHeight + Spacing.two), paddingBottom: bottom + Spacing.five },
          ]}
          data={listData}
          keyExtractor={(c) => c.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={() => <View style={{ height: Spacing.three }} />}
          ListHeaderComponent={
            <>
              {searching ? null : (
                <View style={styles.listGuides}>
                  <TextButton label="Winter guides" onPress={() => router.push(guidesHref)} testID="map-list-guides" />
                </View>
              )}
              {place || (!searching && nothingNear && listData.length) ? (
                <ThemedText
                  type="caption"
                  themeColor="textSecondary"
                  style={styles.listHeader}
                  testID={place ? 'map-list-place' : 'map-list-nothing-near'}>
                  {place ? `Courts near ${place}` : nothingNear}
                </ThemedText>
              ) : null}
            </>
          }
          ListEmptyComponent={
            <View style={styles.listEmpty}>
              {/* Chalk lines still to draw, where nothing is mapped yet. Not while typing or loading, and not
                  for filters that match nothing, so it never pops in and out. */}
              {!searching && !map.loading && !map.courts.length ? (
                <Sketch name="court-corner" size="small" testID="map-list-empty-corner" />
              ) : null}
              <ThemedText type="caption" themeColor="textSecondary" testID="map-list-empty">
                {searching
                  ? search.searching
                    ? 'Searching the catalog'
                    : 'No courts by that name. Try a park, a neighborhood, or a borough.'
                  : map.loading
                    ? 'Finding courts'
                    : filtersOn && found.loading
                      ? 'Looking for matching courts nearby'
                      : nothingNear
                        ? nothingNear
                        : map.courts.length
                          ? 'No courts match. Try fewer filters.'
                          : 'No courts mapped here yet. Paume is mapping New York first.'}
              </ThemedText>
            </View>
          }
          ListFooterComponent={
            <ThemedText type="caption" themeColor="textSecondary" style={{ marginTop: Spacing.four }}>
              {CATALOG_CREDIT}
            </ThemedText>
          }
          renderItem={({ item }) => (
            <LinkRow
              onPress={() => (searching ? pick(item) : open(item.id))}
              surface={markerSurface(item.surfaces)}
              title={rowTitle(item)}
              subtitle={rowSubtitle(item)}
              detail={courtListOpenLine(item)}
              note={courtSourceLabel(item)}
              testID={`explore-court-${item.id}`}
            />
          )}
        />
      )}

      <View
        style={[styles.top, { paddingTop: insets.top + TopTabInset + Spacing.two, backgroundColor: theme.background }]}
        onLayout={(e) => setTopHeight(e.nativeEvent.layout.height)}>
        <View style={styles.searchRow}>
          <Pressable
            onPress={() => input.current?.focus()}
            style={[styles.search, { backgroundColor: theme.backgroundElement }]}>
            <Icon name="magnifyingglass" size={18} color={theme.textSecondary} />
            <TextInput
              ref={input}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="Search any court, park, or neighborhood"
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel="Search courts"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="while-editing"
              style={[styles.input, { color: theme.text }]}
              testID="explore-search"
            />
          </Pressable>
          <Pressable
            onPress={() => setMode(mode === 'map' ? 'list' : 'map')}
            accessibilityRole="button"
            accessibilityLabel={mode === 'map' ? 'Show list' : 'Show map'}
            hitSlop={8}
            style={styles.modeButton}
            testID={mode === 'map' ? 'explore-list' : 'explore-map'}>
            <ThemedText type="smallBold" style={{ fontSize: 15 }}>
              {mode === 'map' ? 'List' : 'Map'}
            </ThemedText>
          </Pressable>
        </View>

        {showMap && searching ? (
          <View testID="search-suggestions" style={styles.suggestions}>
            {place ? (
              <ThemedText type="caption" themeColor="textSecondary" testID="search-place">
                Courts near {place}
              </ThemedText>
            ) : null}
            {entries.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => pick(c)}
                accessibilityRole="button"
                testID={`search-suggestion-${c.id}`}
                style={({ pressed }) => [styles.suggestion, { opacity: pressed ? 0.6 : 1 }]}>
                <ThemedText type="smallBold" numberOfLines={1}>
                  {rowTitle(c)}
                </ThemedText>
                <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                  {rowSubtitle(c)}
                </ThemedText>
              </Pressable>
            ))}
            {!suggestions.length ? (
              <ThemedText type="caption" themeColor="textSecondary">
                {search.searching
                  ? 'Searching the catalog'
                  : 'No courts by that name. Try a park, a neighborhood, or a borough.'}
              </ThemedText>
            ) : null}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.filters}
            accessibilityLabel="Filters">
            {FILTERS.map((f) => {
              const on = filters.has(f.id);
              return (
                <Pressable
                  key={f.id}
                  onPress={() => {
                    const next = toggleFilter(filters, f.id);
                    setFilters(next);
                    track('filter_used', { filter: f.id, on: next.has(f.id), active: next.size });
                  }}
                  accessibilityRole="button"
                  accessibilityHint={f.hint}
                  accessibilityState={{ selected: on }}
                  hitSlop={{ top: 8, bottom: 8 }}
                  testID={`explore-filter-${f.id}`}
                  style={[styles.filter, { borderBottomColor: on ? theme.text : 'transparent' }]}>
                  <ThemedText
                    type={on ? 'smallBold' : 'small'}
                    style={{
                      color: on ? theme.text : theme.textSecondary,
                      fontFamily: on ? BrandFonts.uiSemiBold : BrandFonts.ui,
                    }}>
                    {f.label}
                  </ThemedText>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {notes.length ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {notes.join('. ')}
          </ThemedText>
        ) : null}
        {!showMap && map.error ? (
          <ThemedText type="caption" themeColor="textSecondary">
            Could not load courts: {map.error}
          </ThemedText>
        ) : null}
        {permission === 'undetermined' && !primerDismissed ? (
          <View testID="map-location-primer">
            <ThemedText type="caption" themeColor="textSecondary">
              Paume uses your location, only while the app is open, to show the courts nearest you.
            </ThemedText>
            <View style={styles.primerActions}>
              <TextButton label="Use my location" onPress={request} testID="map-use-location" />
              <Pressable
                onPress={() => setPrimerDismissed(true)}
                accessibilityRole="button"
                accessibilityLabel="Not now, keep showing New York"
                hitSlop={8}
                style={styles.modeButton}
                testID="map-location-not-now">
                <ThemedText type="small" themeColor="textSecondary">
                  Not now
                </ThemedText>
              </Pressable>
            </View>
          </View>
        ) : null}
        {showMap && !searchFocused ? (
          <ThemedText type="caption" themeColor="textSecondary" style={styles.credit}>
            {CATALOG_CREDIT}
          </ThemedText>
        ) : null}
      </View>

      {showMap && status && !searching ? (
        <View pointerEvents="box-none" style={[styles.statusWrap, { top: topHeight + Spacing.two }]}>
          {status}
        </View>
      ) : null}

      {showMap && origin === 'device' && !selectedCourt ? (
        <Pressable
          onPress={recenter}
          accessibilityRole="button"
          accessibilityLabel="Show courts near me"
          testID="map-recenter"
          style={[styles.recenter, { bottom: bottom + Spacing.three, backgroundColor: theme.background }]}>
          <Icon name="location" size={20} color={theme.text} />
        </Pressable>
      ) : null}

      {showMap && selectedCourt ? (
        <View style={[styles.sheetWrap, { bottom }]}>
          <CourtSheet
            court={{ ...selectedCourt, distanceM: distanceMeters(center, selectedCourt.location) }}
            distance={distanceTo(selectedCourt)}
            score={
              summary.ratings || summary.scorePlayers
                ? { score: summary.score, n: summary.scorePlayers, lastRatedAt: summary.lastRatedAt }
                : null
            }
            onCheckIn={() => openCheckin(selectedCourt.id)}
            onOpen={() => open(selectedCourt.id)}
            onClose={() => setSelectedId(null)}
          />
        </View>
      ) : null}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  listEmpty: { gap: Spacing.three, paddingTop: Spacing.two },
  listHeader: { marginBottom: Spacing.three },
  listGuides: { alignItems: 'flex-start', marginBottom: Spacing.three },
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: Spacing.gutter },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.gutter,
    paddingBottom: Spacing.three,
    gap: Spacing.three,
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: Radius.control,
  },
  input: { flex: 1, fontFamily: BrandFonts.ui, fontSize: 15, height: 44 },
  modeButton: { minHeight: 44, justifyContent: 'center' },
  filters: { flexDirection: 'row', gap: 18, paddingRight: Spacing.gutter },
  filter: { paddingVertical: 4, borderBottomWidth: 2 },
  suggestions: { gap: Spacing.one },
  suggestion: { minHeight: 44, justifyContent: 'center', paddingVertical: Spacing.one },
  credit: { fontSize: 11, lineHeight: 15 },
  primerActions: { flexDirection: 'row', gap: Spacing.four },
  statusWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 36,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.control,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  recenter: {
    position: 'absolute',
    right: Spacing.gutter,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  sheetWrap: { position: 'absolute', left: 0, right: 0 },
});
