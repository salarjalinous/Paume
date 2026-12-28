import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';

import { CameraPrimer } from '@/components/photos/camera-primer';
import { fitPhoto } from '@/components/photos/photo-viewer';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Screen } from '@/components/ui/screen';
import { SwitchRow } from '@/components/ui/switch-row';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { invalidate } from '@/lib/data/refresh';
import { addPhoto, loadPhotoOptions, PhotoError, type Upload } from '@/lib/photos/api';
import {
  PEOPLE_NOTE,
  PHOTO_KINDS,
  PHOTO_OFFLINE,
  photoErrorCopy,
  resultLine,
  RETRYABLE,
  SHARE_FRIENDS,
  SHARE_GALLERY,
  VENUE_FORBIDS,
} from '@/lib/photos/copy';
import { discard, pickPhoto, preparePhoto, type Prepared } from '@/lib/photos/prepare';
import type { PhotoKind, PhotoNote, PhotoOptions, PhotoSource } from '@/lib/photos/types';

type Step = 'choose' | 'primer' | 'blocked' | 'preparing' | 'preview' | 'sending' | 'done';

/**
 * Add a photo to one of the player's own check-ins (docs/specs/photos.md section 6): of the court
 * or of the player at the court, from the camera or the library, with who may see it. The server
 * decides what this check-in can still take, and nobody else sees the photo before it is screened.
 */
export default function AddPhotoScreen() {
  const { checkinId } = useLocalSearchParams<{ checkinId: string }>();
  const theme = useTheme();
  const window = useWindowDimensions();
  // Undefined while loading, null when this check-in takes no photo.
  const [options, setOptions] = useState<PhotoOptions | null | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [kind, setKind] = useState<PhotoKind>('court');
  const [source, setSource] = useState<PhotoSource>('camera');
  const [step, setStep] = useState<Step>('choose');
  const [photo, setPhoto] = useState<Prepared | null>(null);
  const [shareFriends, setShareFriends] = useState(true);
  const [gallery, setGallery] = useState(false);
  const [note, setNote] = useState<PhotoNote>('ok');
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const upload = useRef<Upload | null>(null);
  const file = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    loadPhotoOptions([checkinId]).then(
      (m) => {
        if (!live) return;
        const o = m.get(checkinId) ?? null;
        setOptions(o);
        setLoadFailed(false);
        if (o && !o.library.includes('court') && o.library.includes('me')) setKind('me');
      },
      () => live && setLoadFailed(true),
    );
    return () => {
      live = false;
    };
  }, [checkinId, tries]);

  // The working copy goes when the screen does.
  useEffect(
    () => () => {
      if (file.current) discard(file.current);
    },
    [],
  );

  const close = () => (router.canGoBack() ? router.back() : router.replace('/checkins'));

  function keep(next: Prepared | null) {
    if (file.current && file.current !== next?.uri) discard(file.current);
    file.current = next?.uri ?? null;
    upload.current = null;
    setPhoto(next);
  }

  async function pick(from: PhotoSource) {
    setSource(from);
    setError(null);
    try {
      const picked = await pickPhoto(kind, from);
      if (!picked) {
        setStep('choose');
        return;
      }
      setStep('preparing');
      keep(await preparePhoto(picked));
      setGallery(false);
      setStep('preview');
    } catch (e) {
      setError({ message: e instanceof PhotoError ? e.message : photoErrorCopy('bad_photo'), retry: false });
      setStep('choose');
    }
  }

  /** The primer comes first, and the system asks once. */
  async function camera() {
    const p = await ImagePicker.getCameraPermissionsAsync().catch(() => null);
    if (!p || p.granted) return pick('camera');
    setStep(p.canAskAgain ? 'primer' : 'blocked');
  }

  async function allowCamera() {
    const p = await ImagePicker.requestCameraPermissionsAsync().catch(() => null);
    if (p?.granted) return pick('camera');
    setStep(p && !p.canAskAgain ? 'blocked' : 'choose');
  }

  async function send() {
    if (!photo || step === 'sending') return;
    setStep('sending');
    setError(null);
    try {
      const result = await addPhoto(
        { checkinId, kind, source, shareFriends, gallery: canGallery && gallery, bytes: photo.bytes },
        upload,
      );
      track('photo_added', { kind, source, result });
      invalidate('photos');
      setNote(result);
      setStep('done');
    } catch (e) {
      const code = e instanceof PhotoError ? e.code : 'offline';
      setError({ message: e instanceof PhotoError ? e.message : PHOTO_OFFLINE, retry: RETRYABLE.has(code) });
      setStep('preview');
    }
  }

  if (loadFailed || !options) {
    return (
      <Screen underHeader testID="add-photo-screen">
        {loadFailed ? (
          <View style={styles.gap}>
            <ThemedText>{PHOTO_OFFLINE}</ThemedText>
            <TextButton label="Try again" onPress={() => setTries((n) => n + 1)} testID="add-photo-reload" />
          </View>
        ) : options === undefined ? (
          <ActivityIndicator accessibilityLabel="Loading" />
        ) : (
          <ThemedText testID="add-photo-closed">This check-in can’t take another photo.</ThemedText>
        )}
      </Screen>
    );
  }
  if (options.venueForbids) {
    return (
      <Screen underHeader testID="add-photo-screen">
        <ThemedText testID="add-photo-forbidden">{VENUE_FORBIDS}</ThemedText>
      </Screen>
    );
  }
  if (step === 'primer' || step === 'blocked') {
    return (
      <Screen underHeader testID="add-photo-screen">
        <CameraPrimer
          blocked={step === 'blocked'}
          onContinue={() => void allowCamera()}
          onOpenSettings={() => void Linking.openSettings()}
          onBack={() => setStep('choose')}
        />
      </Screen>
    );
  }

  const kinds = PHOTO_KINDS.filter((k) => options.library.includes(k.id) || options.camera.includes(k.id));
  const canCamera = options.camera.includes(kind);
  const canLibrary = options.library.includes(kind);
  const canGallery = options.gallery && kind === 'court' && source === 'camera';
  const size = photo ? fitPhoto(photo, Math.min(window.width, MaxContentWidth) - Spacing.gutter * 2, 420) : null;

  return (
    <Screen
      underHeader
      title={step === 'done' ? 'Photo added' : 'Add a photo'}
      testID="add-photo-screen">
      {step === 'choose' || step === 'preparing' ? (
        <View style={styles.gap}>
          {kinds.length > 1 ? (
            <ChoiceRow
              label="What is it of?"
              options={kinds}
              value={kind}
              onChange={(k) => k && setKind(k)}
              testID="add-photo-kind"
            />
          ) : (
            <ThemedText type="smallBold">{kinds[0]?.label}</ThemedText>
          )}
          <ThemedText type="small" themeColor="textSecondary">
            {PEOPLE_NOTE}
          </ThemedText>
          {error ? <ErrorLine message={error.message} /> : null}
          {step === 'preparing' ? (
            <ActivityIndicator accessibilityLabel="Getting your photo ready" color={theme.textSecondary} />
          ) : (
            <View style={styles.actions}>
              {canCamera ? (
                <PrimaryButton label="Take a photo" onPress={() => void camera()} testID="add-photo-camera" />
              ) : null}
              {canLibrary && canCamera ? (
                <TextButton
                  label="Choose from your library"
                  onPress={() => void pick('library')}
                  testID="add-photo-library"
                />
              ) : canLibrary ? (
                <PrimaryButton
                  label="Choose from your library"
                  onPress={() => void pick('library')}
                  testID="add-photo-library"
                />
              ) : null}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.gap}>
          {photo && size ? (
            <Image
              source={{ uri: photo.uri }}
              style={[styles.photo, size]}
              accessible
              accessibilityRole="image"
              accessibilityLabel={kind === 'me' ? 'Your photo of you at the court' : 'Your photo of the court'}
              testID="add-photo-preview"
            />
          ) : null}
          {step === 'preview' ? (
            <>
              <View>
                <SwitchRow
                  label={SHARE_FRIENDS.label}
                  detail={SHARE_FRIENDS.detail}
                  value={shareFriends}
                  onChange={(v) => {
                    // The choice is part of start_photo, so a changed one starts the upload over.
                    upload.current = null;
                    setShareFriends(v);
                  }}
                  testID="add-photo-friends"
                />
                {canGallery ? (
                  <SwitchRow
                    label={SHARE_GALLERY.label}
                    detail={SHARE_GALLERY.detail}
                    value={gallery}
                    onChange={(v) => {
                      upload.current = null;
                      setGallery(v);
                    }}
                    testID="add-photo-gallery"
                  />
                ) : null}
              </View>
              {error ? <ErrorLine message={error.message} /> : null}
              <View style={styles.actions}>
                {!error || error.retry ? (
                  <PrimaryButton
                    label={error ? 'Try again' : 'Add photo'}
                    onPress={() => void send()}
                    testID="add-photo-send"
                  />
                ) : null}
                <TextButton
                  label="Choose a different photo"
                  onPress={() => {
                    keep(null);
                    setError(null);
                    setStep('choose');
                  }}
                  testID="add-photo-again"
                />
              </View>
            </>
          ) : step === 'sending' ? (
            <View style={styles.sending} accessibilityLiveRegion="polite">
              <ActivityIndicator color={theme.textSecondary} />
              <ThemedText themeColor="textSecondary">Adding your photo</ThemedText>
            </View>
          ) : (
            <>
              <ThemedText accessibilityLiveRegion="polite" testID="add-photo-result">
                {resultLine(note, { shareFriends, gallery: canGallery && gallery })}
              </ThemedText>
              <PrimaryButton label="Done" onPress={close} testID="add-photo-done" />
            </>
          )}
        </View>
      )}
    </Screen>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <ThemedText type="small" accessibilityLiveRegion="polite" testID="add-photo-error">
      {message}
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.three, marginTop: Spacing.three },
  actions: { gap: Spacing.two, marginTop: Spacing.two },
  photo: { alignSelf: 'center', borderRadius: Radius.control },
  sending: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center', justifyContent: 'center', minHeight: 52 },
});
