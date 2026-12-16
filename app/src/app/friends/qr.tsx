import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { QrCode } from '@/components/share/qr-code';
import { BrandFonts, Spacing } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useProfile } from '@/lib/auth/profile';
import { loadMyInviteLink } from '@/lib/share/invites';

/**
 * Your invite as a QR code, full screen, for a friend standing next to you. Always black
 * on white, whatever the app theme, so any camera reads it. Tap anywhere to close.
 */
export default function InviteQrScreen() {
  const { profile } = useProfile();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [link, setLink] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    loadMyInviteLink().then(
      (l) => {
        if (!alive) return;
        setLink(l);
        // Shown on screen for a friend to scan: the invite goes out, but nobody can say whether it was scanned.
        track('invite_shared', { method: 'qr', completed: null });
      },
      () => alive && setLink(null),
    );
    return () => {
      alive = false;
    };
  }, []);
  const size = Math.min(width - Spacing.five * 2, 360);
  const name = profile?.username;
  return (
    <Pressable
      style={[styles.fill, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel="Close QR code"
      testID="invite-qr-screen">
      {link ? (
        <QrCode value={link} size={size} label={`QR code for ${name ? `${name}'s` : 'your'} invite link`} testID="invite-qr" />
      ) : (
        <View style={{ width: size, height: size }} />
      )}
      <View style={styles.caption}>
        <Text style={styles.title}>{name ? `Scan to add ${name}` : 'Scan to add me'}</Text>
        <Text style={styles.note}>
          {link === null ? 'Your code did not load. Close and try again.' : 'Opens Paume, or a page about it. Tap to close.'}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: Spacing.five },
  caption: { alignItems: 'center', gap: Spacing.one, paddingHorizontal: Spacing.five },
  title: { fontFamily: BrandFonts.display, fontSize: 28, lineHeight: 34, color: '#1E2320' },
  note: { fontFamily: BrandFonts.ui, fontSize: 15, lineHeight: 21, color: '#555B55', textAlign: 'center' },
});
