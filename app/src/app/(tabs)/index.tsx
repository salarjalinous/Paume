import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CourtsMap, hasMapboxToken } from '@/components/courts-map';
import { CourtSheet } from '@/components/map/court-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TextButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { LinkRow } from '@/components/ui/link-row';
import { BottomTabInset, BrandFonts, Radius, Spacing, TopTabInset } from '@/constants/theme';
import { useMapCenter } from '@/hooks/use-map-center';
import { useNearbyCourts } from '@/hooks/use-nearby-courts';
import { useTheme } from '@/hooks/use-theme';
import { CATALOG_CREDIT, courtSubtitle } from '@/lib/courts/describe';
import { applyCourtFilters, FILTERS, toggleFilter, type CourtFilter } from '@/lib/courts/filters';
import { markerSurface } from '@/lib/courts/geojson';
import { formatDistance } from '@/lib/geo/format';
import { openCheckin } from '@/lib/navigation';

type Mode = 'map' | 'list';

/**
 * Map: find courts (docs/specs/ui-build.md, Map). Search and surface filters over the
 * nearby catalog; tapping a court on the map opens its sheet, tapping a row opens
 * the court page. Works signed out and without location (falls back to New York).
 * Opening the app never shows the location prompt: a one-line primer explains
 * why first, and only its "Use my location" asks.
 */
export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const router = useRouter();
  const { center, origin, loading, permission, request } = useMapCenter();
  const [primerDismissed, setPrimerDismissed] = useState(false);
  // The list starts below the search bar, filters, notes and primer, however tall they get.
  const [topHeight, setTopHeight] = useState(0);
  const { courts, source, scope, focus, error } = useNearbyCourts(center);
  const [mode, setMode] = useState<Mode>(hasMapboxToken ? 'map' : 'list');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ReadonlySet<CourtFilter>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const shown = useMemo(() => applyCourtFilters(courts, filters, query), [courts, filters, query]);
  const selected = selectedId ? (shown.find((c) => c.id === selectedId) ?? null) : null;
  const distanceFor = (m: number) => (origin === 'device' ? formatDistance(m) : null);
  const open = (id: string) => router.push({ pathname: '/court/[id]', params: { id } });

  if (loading) {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  const notes = [
    // Builds without a backend show a few example courts; say so plainly.
    source === 'sample' ? 'Example courts in this preview build, not the live catalog' : null,
    scope === 'city' && origin === 'device' ? 'No courts mapped near you yet. Showing New York' : null,
    error ? `Could not load courts: ${error}` : null,
    mode === 'map' && !hasMapboxToken ? 'The map needs the development build. Showing the list' : null,
  ].filter(Boolean);
  const showMap = mode === 'map' && hasMapboxToken;
  const bottom = insets.bottom + BottomTabInset;

  return (
    <ThemedView style={styles.container} testID="explore-screen">
      {showMap ? (
        <CourtsMap
          center={focus}
          zoom={scope === 'city' ? 11 : 13}
          showUser={origin === 'device'}
          courts={shown}
          selectedId={selectedId}
          onSelectCourt={setSelectedId}
          onPressMap={() => setSelectedId(null)}
        />
      ) : (
        <FlatList
          style={{ backgroundColor: theme.background }}
          contentContainerStyle={[
            styles.list,
            { paddingTop: Math.max(insets.top + 150, topHeight + Spacing.two), paddingBottom: bottom + Spacing.five },
          ]}
          data={shown}
          keyExtractor={(c) => c.id}
          keyboardDismissMode="on-drag"
          ItemSeparatorComponent={() => <View style={{ height: Spacing.three }} />}
          ListEmptyComponent={
            <ThemedText type="caption" themeColor="textSecondary">
              {courts.length
                ? 'No courts match. Try fewer filters.'
                : 'No courts mapped here yet. Paume is mapping New York first.'}
            </ThemedText>
          }
          ListFooterComponent={
            <ThemedText type="caption" themeColor="textSecondary" style={{ marginTop: Spacing.four }}>
              {CATALOG_CREDIT}
            </ThemedText>
          }
          renderItem={({ item }) => (
            <LinkRow
              onPress={() => open(item.id)}
              surface={markerSurface(item.surfaces)}
              title={item.name}
              subtitle={courtSubtitle(item, distanceFor(item.distanceM))}
              testID={`explore-court-${item.id}`}
            />
          )}
        />
      )}

      <View
        style={[styles.top, { paddingTop: insets.top + TopTabInset + Spacing.two, backgroundColor: theme.background }]}
        onLayout={(e) => setTopHeight(e.nativeEvent.layout.height)}>
        <View style={styles.searchRow}>
          <View style={[styles.search, { backgroundColor: theme.backgroundElement }]}>
            <Icon name="magnifyingglass" size={18} color={theme.textSecondary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search courts or a neighborhood"
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel="Search courts"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="while-editing"
              style={[styles.input, { color: theme.text }]}
              testID="explore-search"
            />
          </View>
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
        <View style={styles.filters} accessibilityLabel="Filters">
          {FILTERS.map((f) => {
            const on = filters.has(f.id);
            return (
              <Pressable
                key={f.id}
                onPress={() => setFilters((s) => toggleFilter(s, f.id))}
                accessibilityRole="button"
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
        </View>
        {notes.length ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {notes.join('. ')}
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
        {showMap ? (
          <ThemedText type="caption" themeColor="textSecondary" style={styles.credit}>
            {CATALOG_CREDIT}
          </ThemedText>
        ) : null}
      </View>

      {showMap && selected ? (
        <View style={[styles.sheetWrap, { bottom }]}>
          <CourtSheet
            court={selected}
            distance={distanceFor(selected.distanceM)}
            onCheckIn={() => openCheckin(selected.id)}
            onOpen={() => open(selected.id)}
            onClose={() => setSelectedId(null)}
          />
        </View>
      ) : null}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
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
  filters: { flexDirection: 'row', gap: 18 },
  filter: { paddingVertical: 4, borderBottomWidth: 2 },
  credit: { fontSize: 11, lineHeight: 15 },
  primerActions: { flexDirection: 'row', gap: Spacing.four },
  sheetWrap: { position: 'absolute', left: 0, right: 0 },
});
