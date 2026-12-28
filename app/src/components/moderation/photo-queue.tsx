import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  decidePhoto,
  isFlagged,
  loadModPhotos,
  modPhotoUrl,
  photoAbout,
  photoActionLabel,
  photoActions,
  photoConfirm,
  photoScreenLine,
  photoWhy,
  type ModPhoto,
  type PhotoAction,
} from '@/lib/moderation/photos';
import { sheet } from '@/lib/social/api';

/**
 * Photos waiting for a person: reported and held ones first, then the gallery
 * (docs/specs/photos.md section 7). No photo loads until the moderator asks for it, so nobody is
 * shown something hard to look at by opening the screen.
 */
export function PhotoQueue() {
  const [rows, setRows] = useState<ModPhoto[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    loadModPhotos().then(
      (r) => {
        setRows(r);
        setError(null);
      },
      (e) => {
        setRows([]);
        setError(e instanceof Error ? e.message : 'Could not load photos.');
      },
    );
  }, []);
  useFocusEffect(reload);

  function decide(p: ModPhoto) {
    const actions = photoActions(p);
    sheet(photoAbout(p), actions.map((a) => photoActionLabel(p, a)), undefined, (i) => confirm(p, actions[i]));
  }

  function confirm(p: ModPhoto, action: PhotoAction) {
    Alert.alert(photoActionLabel(p, action), photoConfirm(p, action), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        style: action.startsWith('remove') || action === 'discard' ? 'destructive' : 'default',
        onPress: async () => {
          try {
            await decidePhoto(p.photo_id, action);
          } catch (e) {
            Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
          }
          reload();
        },
      },
    ]);
  }

  return (
    <Section title="Photos" testID="moderation-photos" gap={Spacing.five}>
      {error ? (
        <ThemedText type="default">{error}</ThemedText>
      ) : !rows ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Opening
        </ThemedText>
      ) : rows.length === 0 ? (
        <ThemedText type="default">Nothing waiting. Thank you.</ThemedText>
      ) : (
        rows.map((p) => <PhotoItem key={p.photo_id} photo={p} onDecide={() => decide(p)} />)
      )}
    </Section>
  );
}

function PhotoItem({ photo, onDecide }: { photo: ModPhoto; onDecide: () => void }) {
  const theme = useTheme();
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'hidden' | 'loading' | 'shown' | 'failed'>('hidden');

  async function show() {
    setState('loading');
    const link = await modPhotoUrl(photo).catch(() => null);
    setUrl(link);
    setState(link ? 'shown' : 'failed');
  }

  return (
    <View style={styles.item} testID={`mod-photo-${photo.photo_id}`}>
      <ThemedText type="smallBold">{photoWhy(photo)}</ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        {photoAbout(photo)}
      </ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        {photoScreenLine(photo)}
      </ThemedText>
      {state === 'shown' && url ? (
        <Image
          source={{ uri: url }}
          style={[styles.photo, { backgroundColor: theme.backgroundElement }]}
          resizeMode="contain"
          accessible
          accessibilityRole="image"
          accessibilityLabel="The photo to review"
          onError={() => setState('failed')}
          testID={`mod-photo-image-${photo.photo_id}`}
        />
      ) : null}
      {state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading the photo" /> : null}
      {state === 'failed' ? <ThemedText type="small">The photo did not load.</ThemedText> : null}
      <View style={styles.actions}>
        {state === 'shown' ? (
          <TextButton label="Hide the photo" onPress={() => setState('hidden')} />
        ) : (
          <TextButton
            label={isFlagged(photo) ? 'Show the flagged photo' : 'Show the photo'}
            onPress={() => void show()}
            testID={`mod-photo-show-${photo.photo_id}`}
          />
        )}
        <TextButton label="Decide" onPress={onDecide} testID={`mod-photo-decide-${photo.photo_id}`} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: Spacing.one },
  photo: { width: '100%', height: 360, borderRadius: Radius.control, marginTop: Spacing.two },
  actions: { flexDirection: 'row', gap: Spacing.four },
});
