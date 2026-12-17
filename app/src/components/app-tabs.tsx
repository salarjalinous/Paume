import { NativeTabs } from 'expo-router/native-tabs';
import { useEffect, useReducer, useSyncExternalStore } from 'react';

import { useTheme } from '@/hooks/use-theme';
import { useIsMinor } from '@/lib/age/band';
import { analyticsAudience, subscribeAnalyticsAudience } from '@/lib/analytics/audience';
import { onSocialFlagChange, readSocialTabVisible } from '@/lib/flags/social';

/** Every tab the app can show: its route in `app/(tabs)`, label and icons. */
export const TABS = {
  home: { label: 'Home', sf: 'tennisball', md: 'sports_tennis' },
  index: { label: 'Map', sf: 'map', md: 'map' },
  ranked: { label: 'Ranked', sf: 'list.number', md: 'format_list_numbered' },
  social: { label: 'Friends', sf: 'person.2', md: 'group' },
  profile: { label: 'Stadium', sf: 'building.columns', md: 'stadium' },
} as const;

export type TabName = keyof typeof TABS;

/**
 * The tab bar, in order (docs/decisions.md, Home replaces the Check in tab, pending the
 * founder's confirmation). Home comes first and the app opens on it (`app/+native-intent.tsx`
 * sends a plain launch to `/home`, since the map keeps the index route). Another
 * arrangement, such as Home in place of Ranked or six tabs, is a change to this list
 * (plus a route file for any new tab).
 */
export const TAB_ORDER: readonly TabName[] = ['home', 'index', 'ranked', 'social', 'profile'];

/** Where Android's back button and a hidden tab lead: the first tab. */
export const FIRST_TAB: TabName = TAB_ORDER[0];

export default function AppTabs() {
  // Follows the theme picked in settings, not the phone's appearance.
  const colors = useTheme();
  // Friends can be hidden remotely. The flag comes through analytics, which starts only once
  // the account's age allows it, so the reader starts again when the audience changes.
  const audience = useSyncExternalStore(subscribeAnalyticsAudience, analyticsAudience, analyticsAudience);
  const [, flagsChanged] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onSocialFlagChange(flagsChanged), [audience]);
  // Read on every render: cheap, and current after an audience change or a flag load.
  const socialVisible = readSocialTabVisible();
  // Friends is for people 18 and over: never shown to a teen (founder decision 2026-12-17).
  const minor = useIsMinor();

  return (
    // No pill behind the selected tab (Android's indicator, the web preview's highlight):
    // the accent label marks it, as on iOS.
    <NativeTabs
      backgroundColor={colors.background}
      disableIndicator
      indicatorColor={colors.background}
      tintColor={colors.accent}
      labelStyle={{ selected: { color: colors.accent } }}>
      {TAB_ORDER.map((name) => (
        <NativeTabs.Trigger key={name} name={name} hidden={name === 'social' && (!socialVisible || minor)}>
          <NativeTabs.Trigger.Label>{TABS[name].label}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={TABS[name].sf} md={TABS[name].md} />
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
