import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { EBGaramond_400Regular } from '@expo-google-fonts/eb-garamond/400Regular';
import { EBGaramond_400Regular_Italic } from '@expo-google-fonts/eb-garamond/400Regular_Italic';
import { EBGaramond_500Medium } from '@expo-google-fonts/eb-garamond/500Medium';
import { HankenGrotesk_400Regular } from '@expo-google-fonts/hanken-grotesk/400Regular';
import { HankenGrotesk_500Medium } from '@expo-google-fonts/hanken-grotesk/500Medium';
import { HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk/600SemiBold';
import { Roboto_400Regular } from '@expo-google-fonts/roboto/400Regular';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { PostHogProvider } from 'posthog-react-native';
import { useEffect, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { Colors } from '@/constants/theme';
import { getAnalytics, POSTHOG_AUTOCAPTURE } from '@/lib/analytics';
import { useScreenTracking } from '@/lib/analytics/use-screen-tracking';

SplashScreen.preventAutoHideAsync();

function Analytics({ children }: { children: ReactNode }) {
  useScreenTracking();
  const client = getAnalytics();
  if (!client) return children;
  return (
    <PostHogProvider client={client} autocapture={POSTHOG_AUTOCAPTURE}>
      {children}
    </PostHogProvider>
  );
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme === 'dark' ? 'dark' : 'light'];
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
  const ready = fontsLoaded || fontError != null;
  useEffect(() => {
    // On a font error, fall back to system fonts rather than block launch.
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;
  return (
    <Analytics>
      <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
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
          <Stack.Screen name="account" options={{ title: 'Account', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/index" options={{ title: 'Friends', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/find" options={{ title: 'Find friends', headerBackTitle: 'Back' }} />
          <Stack.Screen name="friends/age" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="friends/terms" options={{ title: '', presentation: 'modal' }} />
          <Stack.Screen name="checkins" options={{ title: 'Check-ins', headerBackTitle: 'Back' }} />
          <Stack.Screen name="moderation" options={{ title: 'Moderation', headerBackTitle: 'Back' }} />
          <Stack.Screen name="camera-primer" options={{ presentation: 'modal', headerShown: false }} />
        </Stack>
      </ThemeProvider>
    </Analytics>
  );
}
