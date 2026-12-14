import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CourtsMap, hasMapboxToken } from '@/components/courts-map';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { LinkRow } from '@/components/ui/link-row';
import { BottomTabInset, Spacing, SurfaceColors } from '@/constants/theme';
import { useMapCenter } from '@/hooks/use-map-center';
import { useNearbyCourts } from '@/hooks/use-nearby-courts';
import { useTheme } from '@/hooks/use-theme';
import { CATALOG_CREDIT, courtSubtitle } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { formatDistance } from '@/lib/geo/format';

type View_ = 'map' | 'list';

/** Explore: find courts. Map and list of the same nearby catalog. */
export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const router = useRouter();
  const { center, origin, loading } = useMapCenter();
  const { courts, source, scope, focus, error } = useNearbyCourts(center);
  const [view, setView] = useState<View_>(hasMapboxToken ? 'map' : 'list');
  const open = (id: string) => router.push({ pathname: '/court/[id]', params: { id } });

  if (loading) {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  const notes = [
    source === 'sample' ? 'Sample courts' : null,
    scope === 'city' && origin === 'device' ? 'No courts mapped near you yet. Showing New York' : null,
    error ? `Could not load courts: ${error}` : null,
  ].filter(Boolean);

  return (
    <ThemedView style={styles.container} testID="explore-screen">
      {view === 'map' && hasMapboxToken ? (
        <CourtsMap
          center={focus}
          zoom={scope === 'city' ? 11 : 13}
          showUser={origin === 'device'}
          courts={courts}
          onSelectCourt={open}
        />
      ) : (
        <FlatList
          style={{ backgroundColor: theme.background }}
          contentContainerStyle={[
            styles.list,
            { paddingTop: insets.top + 96, paddingBottom: insets.bottom + BottomTabInset + Spacing.five },
          ]}
          data={courts}
          keyExtractor={(c) => c.id}
          ItemSeparatorComponent={() => <View style={{ height: Spacing.three }} />}
          ListEmptyComponent={
            <ThemedText type="caption" themeColor="textSecondary">
              No courts mapped here yet. Paume is mapping New York first.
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
              marker={SurfaceColors[markerSurface(item.surfaces)]}
              title={item.name}
              subtitle={courtSubtitle(item, origin === 'device' ? formatDistance(item.distanceM) : null)}
              testID={`explore-court-${item.id}`}
            />
          )}
        />
      )}

      <View style={[styles.top, { paddingTop: insets.top + Spacing.three, backgroundColor: theme.background }]}>
        <View style={styles.switch} accessibilityRole="tablist">
          {(['map', 'list'] as const).map((v) => (
            <Pressable
              key={v}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === v }}
              onPress={() => setView(v)}
              hitSlop={10}
              testID={`explore-${v}`}>
              <ThemedText
                type="heading"
                style={{ color: view === v ? theme.text : theme.textSecondary, fontSize: view === v ? 28 : 22 }}>
                {v === 'map' ? 'Map' : 'List'}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        {notes.length ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {notes.join('. ')}
          </ThemedText>
        ) : null}
        {view === 'map' && !hasMapboxToken ? (
          <ThemedText type="caption" themeColor="textSecondary">
            The map needs the development build. Showing the list.
          </ThemedText>
        ) : null}
        {view === 'map' && hasMapboxToken ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {CATALOG_CREDIT}
          </ThemedText>
        ) : null}
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: Spacing.four },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.two,
    gap: Spacing.one,
  },
  switch: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.four },
});
