import { NativeTabs } from 'expo-router/native-tabs';
import { useEffect, useState } from 'react';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { onSocialFlagChange, readSocialTabVisible } from '@/lib/flags/social';

/**
 * Five native tabs (docs/specs/ui-build.md, founder OK 2026-12-15): Map, Ranked,
 * Check in, Friends, Stadium. Map is the index route, so the app opens on it.
 * Friends can be hidden remotely.
 */
export const TAB_ORDER = ['index', 'ranked', 'checkin', 'social', 'profile'] as const;

export default function AppTabs() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const [socialVisible, setSocialVisible] = useState(readSocialTabVisible);
  useEffect(() => onSocialFlagChange(setSocialVisible), []);

  return (
    // No pill behind the selected tab (Android's indicator, the web preview's highlight):
    // the accent label marks it, as on iOS.
    <NativeTabs
      backgroundColor={colors.background}
      disableIndicator
      indicatorColor={colors.background}
      tintColor={colors.accent}
      labelStyle={{ selected: { color: colors.accent } }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Map</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="map" md="map" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="ranked">
        <NativeTabs.Trigger.Label>Ranked</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="list.number" md="format_list_numbered" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="checkin">
        <NativeTabs.Trigger.Label>Check in</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="tennisball" md="sports_tennis" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="social" hidden={!socialVisible}>
        <NativeTabs.Trigger.Label>Friends</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.2" md="group" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Label>Stadium</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="building.columns" md="stadium" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
