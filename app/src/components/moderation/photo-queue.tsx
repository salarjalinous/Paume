import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  decideEvidence,
  decidePhoto,
  evidenceAbout,
  evidenceActionLabel,
  evidenceConfirm,
  evidenceWhy,
  isFlagged,
  loadModEvidence,
  loadModPhotos,
  modPhotoUrl,
  photoAbout,
  photoActionLabel,
  photoActions,
  photoConfirm,
  photoScreenLine,
  photoWhy,
  type EvidenceAction,
  type ModEvidence,
  type ModPhoto,
} from '@/lib/moderation/photos';
import { sheet } from '@/lib/social/api';

const EVIDENCE_ACTIONS: EvidenceAction[] = ['release', 'legal_hold'];

/**
 * Photos waiting for a person: reported and held ones first, then the gallery, then what was kept
 * from deleted accounts (docs/specs/photos.md section 7). No photo loads until the moderator asks for it, so nobody is
 * shown something hard to look at by opening the screen.
 */
export function PhotoQueue() {
  const [rows, setRows] = useState<ModPhoto[] | undefined>(undefined);
  const [evidence, setEvidence] = useState<ModEvidence[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([loadModPhotos(), loadModEvidence()]).then(
      ([r, e]) => {
        setRows(r);
        setEvidence(e);
        setError(null);
      },
      (e) => {
        setRows([]);
        setError(e instanceof Error ? e.message : 'Could not load photos.');
      },
    );
  }, []);
  useFocusEffect(reload);

  /** Asks which decision, says what it does, then does it. */
  function decide<A extends string>(d: {
    about: string;
    actions: A[];
    label: (a: A) => string;
    explain: (a: A) => string;
    destructive: (a: A) => boolean;
    run: (a: A) => Promise<void>;
  }) {
    sheet(d.about, d.actions.map(d.label), undefined, (i) => {
      const action = d.actions[i];
      Alert.alert(d.label(action), d.explain(action), [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          style: d.destructive(action) ? 'destructive' : 'default',
          onPress: async () => {
            try {
              await d.run(action);
            } catch (e) {
              Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
            }
            reload();
          },
        },
      ]);
    });
  }

  const decideOnPhoto = (p: ModPhoto) =>
    decide({
      about: photoAbout(p),
      actions: photoActions(p),
      label: (a) => photoActionLabel(p, a),
      explain: (a) => photoConfirm(p, a),
      destructive: (a) => a.startsWith('remove') || a === 'discard',
      run: (a) => decidePhoto(p.photo_id, a),
    });

  const decideOnEvidence = (e: ModEvidence) =>
    decide({
      about: evidenceAbout(e),
      actions: EVIDENCE_ACTIONS,
      label: evidenceActionLabel,
      explain: evidenceConfirm,
      destructive: (a) => a === 'release',
      run: (a) => decideEvidence(e.photo_id, a),
    });

  return (
    <>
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
          rows.map((p) => (
            <PhotoItem
              key={p.photo_id}
              photo={p}
              flagged={isFlagged(p)}
              why={photoWhy(p)}
              about={photoAbout(p)}
              onDecide={() => decideOnPhoto(p)}
            />
          ))
        )}
      </Section>
      {evidence.length > 0 ? (
        <Section title="From deleted accounts" testID="moderation-evidence" gap={Spacing.five}>
          {evidence.map((e) => (
            <PhotoItem
              key={e.photo_id}
              photo={e}
              flagged
              why={evidenceWhy(e)}
              about={evidenceAbout(e)}
              onDecide={e.legal_hold_at ? undefined : () => decideOnEvidence(e)}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
}

function PhotoItem({
  photo,
  flagged,
  why,
  about,
  onDecide,
}: {
  photo: ModPhoto | ModEvidence;
  flagged: boolean;
  why: string;
  about: string;
  /** Left out when there is nothing left to decide. */
  onDecide?: () => void;
}) {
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
      <ThemedText type="smallBold">{why}</ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        {about}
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
            label={flagged ? 'Show the flagged photo' : 'Show the photo'}
            onPress={() => void show()}
            testID={`mod-photo-show-${photo.photo_id}`}
          />
        )}
        {onDecide ? (
          <TextButton label="Decide" onPress={onDecide} testID={`mod-photo-decide-${photo.photo_id}`} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: Spacing.one },
  photo: {
    width: '100%',
    height: 360,
    borderRadius: Radius.control,
    marginTop: Spacing.two,
  },
  actions: { flexDirection: 'row', gap: Spacing.four },
});
