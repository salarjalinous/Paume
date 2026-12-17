import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { EBGaramond_400Regular } from '@expo-google-fonts/eb-garamond/400Regular';
import { EBGaramond_400Regular_Italic } from '@expo-google-fonts/eb-garamond/400Regular_Italic';
import { EBGaramond_500Medium } from '@expo-google-fonts/eb-garamond/500Medium';
import { HankenGrotesk_400Regular } from '@expo-google-fonts/hanken-grotesk/400Regular';
import { HankenGrotesk_500Medium } from '@expo-google-fonts/hanken-grotesk/500Medium';
import { HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk/600SemiBold';
import { Roboto_400Regular } from '@expo-google-fonts/roboto/400Regular';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState, type ReactNode } from 'react';
import { Appearance, Platform } from 'react-native';

import { TermsCheck } from '@/components/legal/terms-check';
import { NotificationObserver } from '@/components/notifications/notification-observer';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useAnalyticsAudience } from '@/lib/analytics/use-audience';
import { useScreenTracking } from '@/lib/analytics/use-screen-tracking';
import { useRefreshOnAccountChange, useRefreshOnForeground } from '@/lib/data/use-refresh';
import { loadThemePreference } from '@/lib/theme/preference';

SplashScreen.preventAutoHideAsync();

// The tabs sit under every other screen, so a deep link (paume://court/<id>) opens with
// Back leading to them rather than a page with no way out.
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Analytics follows the account's age (lib/analytics/audience.ts): PostHog starts only for an
 * adult, or signed out on a phone no teen used, and never for a teen or an unanswered age. No
 * PostHogProvider: nothing reads its context and autocapture stays off, so the client is started
 * lazily by getAnalytics, only once the audience allows it.
 */
function Analytics({ children }: { children: ReactNode }) {
  const audience = useAnalyticsAudience();
  useScreenTracking(audience === 'allowed');
  return children;
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const colors = useTheme();
  // Mounted tabs reload stale data on foreground, and everything on an account change.
  useRefreshOnForeground();
  useRefreshOnAccountChange();
  const [themeLoaded, setThemeLoaded] = useState(false);
  useEffect(() => {
    loadThemePreference().finally(() => setThemeLoaded(true));
  }, []);
  useEffect(() => {
    // The app ships light (app.json userInterfaceStyle). On iPhone, the Dark theme turns the
    // window dark too, so the native tab bar, alerts and keyboard match. Android is left
    // alone: changing its night mode recreates the activity; its tab bar takes our colors.
    if (Platform.OS === 'ios') Appearance.setColorScheme(colorScheme);
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colorScheme, colors.background]);
  const [fontsLoaded, fontError] = useFonts({
    EBGaramond_400Regular,
    EBGaramond_400Regular_Italic,
    EBGaramond_500Medium,
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_600SemiBold,
    // Google Maps attribution text must be Roboto (docs/specs/google-places.md).
    Roboto_400Regular,
  });
  const ready = (fontsLoaded || fontError != null) && themeLoaded;
  useEffect(() => {
    // On a font error, fall back to system fonts rather than block launch.
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;
  const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme: Theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.accent,
      background: colors.background,
      card: colors.background,
      text: colors.text,
      border: colors.rule,
    },
  };
  return (
    <Analytics>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
        <NotificationObserver />
        <TermsCheck />
        {/* Root stack: the five tabs, plus screens pushed above them. */}
        <Stack
          screenOptions={{
            headerShadowVisible: false,
            headerTintColor: colors.accent,
            headerStyle: { backgroundColor: colors.background },
            headerTitleStyle: { color: colors.text },
            contentStyle: { backgroundColor: colors.background },
          }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="court/[id]" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="checkin" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="rate/[checkinId]" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="rank/[courtId]" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen
            name="choose-username"
            options={{ presentation: 'modal', headerShown: false, gestureEnabled: false }}
          />
          <Stack.Screen name="auth/callback" options={{ headerShown: false, animation: 'none' }} />
          <Stack.Screen name="terms-update" options={{ title: '', presentation: 'modal', gestureEnabled: false }} />
          <Stack.Screen name="age" options={{ title: '', presentation: 'modal', gestureEnabled: false }} />
          <Stack.Screen name="account" options={{ title: 'Settings', headerBackTitle: 'Back' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications', headerBackTitle: 'Back' }} />
          <Stack.Screen name="open-source" options={{ title: 'Open source notices', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/index" options={{ title: 'Friends', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/find" options={{ title: 'Find friends', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/gate" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="friends/age" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="friends/terms" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="friends/invite" options={{ title: 'Invite a friend', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/qr" options={{ presentation: 'fullScreenModal', headerShown: false }} />
          <Stack.Screen name="u/[code]" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="c/[id]" options={{ headerShown: false, animation: 'none' }} />
          <Stack.Screen name="share-stamp" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="checkins" options={{ title: 'Check-ins', headerBackTitle: 'Back' }} />
          <Stack.Screen name="points" options={{ title: 'How points work', presentation: 'modal' }} />
          <Stack.Screen name="scores" options={{ title: 'How scores work', presentation: 'modal' }} />
          <Stack.Screen name="moderation" options={{ title: 'Moderation', headerBackTitle: 'Back' }} />
          <Stack.Screen name="camera-primer" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="hit/plan" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="log" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="hit-log/[checkinId]" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="year" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="passport" options={{ title: 'Court Passport', headerBackTitle: 'Back' }} />
          <Stack.Screen name="h/[code]" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="guides/index" options={{ title: 'Winter guides', headerBackTitle: 'Back' }} />
          <Stack.Screen name="guides/[id]" options={{ title: '', headerBackTitle: 'Back' }} />
          <Stack.Screen name="seasons" options={{ title: 'Season calendar', headerBackTitle: 'Back' }} />
          <Stack.Screen name="permit" options={{ title: 'Permit wallet', headerBackTitle: 'Back' }} />
        </Stack>
      </ThemeProvider>
    </Analytics>
  );
}
