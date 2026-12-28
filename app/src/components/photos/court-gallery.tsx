import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth/session';
import { GALLERY_BUCKET } from '@/lib/photos/api';
import { galleryCaption } from '@/lib/photos/copy';
import { openPhotoReport } from '@/lib/photos/report';
import type { GalleryPhoto } from '@/lib/photos/types';

import { PhotoThumb } from './photo-thumb';
import { PhotoViewer } from './photo-viewer';

/**
 * Photos of the court from players, without names and by month only. A person looked at each one
 * first. Hidden when there are none. Anyone signed in can report one; signed out, the email
 * address works too (docs/specs/photos.md section 7).
 */
export function CourtGallery({ photos, courtName }: { photos: readonly GalleryPhoto[]; courtName: string }) {
  const session = useSession();
  const [openId, setOpenId] = useState<string | null>(null);
  const [reported, setReported] = useState<readonly string[]>([]);
  const shown = photos.filter((p) => !reported.includes(p.id));
  if (!shown.length) return null;
  const open = shown.find((p) => p.id === openId) ?? null;
  const label = (p: GalleryPhoto) => `Photo of ${courtName}. ${galleryCaption(p.month)}`;
  return (
    <Section title="Photos from players" testID="court-gallery">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {shown.map((p) => (
          <PhotoThumb
            key={p.id}
            url={p.thumbUrl}
            label={label(p)}
            onPress={() => setOpenId(p.id)}
            testID={`gallery-photo-${p.id}`}
          />
        ))}
      </ScrollView>
      {open ? (
        <PhotoViewer
          photo={open}
          bucket={GALLERY_BUCKET}
          label={label(open)}
          caption={galleryCaption(open.month)}
          onClose={() => setOpenId(null)}>
          {session ? (
            <TextButton
              label="Report this photo"
              onPress={() => openPhotoReport(open.id, () => setReported((r) => [...r, open.id]))}
              testID="photo-report"
            />
          ) : (
            <View testID="photo-report-signed-out">
              <TextButton
                label="Sign in to report this photo"
                onPress={() => {
                  setOpenId(null);
                  router.push({ pathname: '/sign-in', params: { next: 'court' } });
                }}
                testID="photo-report-sign-in"
              />
              <ThemedText
                type="caption"
                themeColor="textSecondary"
                accessibilityRole="link"
                onPress={() => Linking.openURL('mailto:hello@playpaume.com')}>
                Or email hello@playpaume.com.
              </ThemedText>
            </View>
          )}
        </PhotoViewer>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({ row: { gap: Spacing.two } });
