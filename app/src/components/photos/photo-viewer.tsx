import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { fullUrl } from '@/lib/photos/api';
import type { PhotoFile } from '@/lib/photos/types';

/** The size a photo is drawn at: the full width, but never so tall that what is under it is lost. */
export function fitPhoto(photo: Pick<PhotoFile, 'width' | 'height'>, maxWidth: number, maxHeight: number) {
  const ratio = photo.width && photo.height ? photo.width / photo.height : 1;
  const width = Math.min(maxWidth, maxHeight * ratio);
  return { width: Math.round(width), height: Math.round(width / ratio) };
}

/** One photo opened larger, with its caption and what can be done about it underneath. */
export function PhotoViewer({
  photo,
  bucket,
  label,
  caption,
  onClose,
  children,
}: {
  photo: PhotoFile;
  bucket: string;
  /** For screen readers. */
  label: string;
  caption: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const path = photo.fullPath;

  useEffect(() => {
    let live = true;
    fullUrl(bucket, path).then(
      (u) => live && (u ? setUrl(u) : setFailed(true)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [bucket, path]);

  const size = fitPhoto(photo, Math.min(window.width, MaxContentWidth) - Spacing.gutter * 2, window.height * 0.62);
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView
        testID="photo-viewer"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + Spacing.five }]}>
        <View style={styles.inner}>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            hitSlop={8}
            style={styles.close}
            testID="photo-viewer-close">
            <ThemedText type="linkPrimary" style={styles.closeText}>
              Close
            </ThemedText>
          </Pressable>
          {path ? (
            <View style={[styles.frame, size, { backgroundColor: theme.backgroundElement }]}>
              {url ? (
                <Image
                  source={{ uri: url }}
                  style={size}
                  resizeMode="contain"
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={label}
                  onError={() => setFailed(true)}
                  testID="photo-viewer-image"
                />
              ) : failed ? null : (
                <ActivityIndicator accessibilityLabel="Loading the photo" color={theme.textSecondary} />
              )}
            </View>
          ) : null}
          {failed ? (
            <ThemedText type="small" themeColor="textSecondary" testID="photo-viewer-failed">
              The photo did not load. Check your connection and open it again.
            </ThemedText>
          ) : null}
          <ThemedText type="small" themeColor="textSecondary" testID="photo-viewer-caption">
            {caption}
          </ThemedText>
          {children}
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.gutter, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth, gap: Spacing.three },
  close: { minHeight: 52, justifyContent: 'center', alignSelf: 'flex-end' },
  closeText: { fontSize: 15 },
  frame: { alignSelf: 'center', borderRadius: Radius.control, overflow: 'hidden', justifyContent: 'center' },
});
