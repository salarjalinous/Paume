import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { SwitchRow } from '@/components/ui/switch-row';
import { Spacing } from '@/constants/theme';
import type { CheckinPhotos as Data } from '@/hooks/use-photos';
import { invalidate } from '@/lib/data/refresh';
import { addPhotoHref } from '@/lib/navigation';
import { deletePhoto, PHOTO_BUCKET, setPhotoSharing } from '@/lib/photos/api';
import {
  photoBadge,
  photoLabel,
  photoStatus,
  SHARE_FRIENDS,
  SHARE_GALLERY,
  VENUE_FORBIDS,
} from '@/lib/photos/copy';
import type { MyPhoto } from '@/lib/photos/types';

import { PhotoThumb } from './photo-thumb';
import { PhotoViewer } from './photo-viewer';

/**
 * The player's own photos on one check-in, and "Add a photo" while there is still time
 * (docs/specs/photos.md section 6). Renders nothing when there is neither, which is also what
 * under-18s, signed-out players and everyone while photos are off get from the server.
 */
export function CheckinPhotos({
  checkinId,
  courtName,
  data,
  centered = false,
}: {
  checkinId: string;
  courtName: string;
  data: Data;
  centered?: boolean;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const { photos, options } = data;
  if (!photos.length && !options) return null;
  const open = photos.find((p) => p.id === openId) ?? null;
  return (
    <View style={[styles.block, centered && styles.centered]} testID={`checkin-photos-${checkinId}`}>
      {photos.length ? (
        <View style={styles.thumbs}>
          {photos.map((p) => (
            <PhotoThumb
              key={p.id}
              url={p.thumbUrl}
              label={photoLabel(p.kind, courtName)}
              badge={photoBadge(p)}
              onPress={() => setOpenId(p.id)}
              testID={`my-photo-${p.id}`}
            />
          ))}
        </View>
      ) : null}
      {options?.venueForbids ? (
        <ThemedText type="caption" themeColor="textSecondary" testID={`checkin-photos-forbidden-${checkinId}`}>
          {VENUE_FORBIDS}
        </ThemedText>
      ) : options ? (
        <TextButton
          label={photos.length ? 'Add another photo' : 'Add a photo'}
          accessibilityLabel={`Add a photo to your check-in at ${courtName}`}
          onPress={() => router.push(addPhotoHref(checkinId))}
          testID={`checkin-add-photo-${checkinId}`}
        />
      ) : null}
      {open ? <OwnPhoto photo={open} courtName={courtName} onClose={() => setOpenId(null)} /> : null}
    </View>
  );
}

/** One of the player's own photos: where it stands, who can see it, and Delete. */
function OwnPhoto({ photo, courtName, onClose }: { photo: MyPhoto; courtName: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  // Shown at once; the reload after the write brings the server's answer.
  const [friends, setFriends] = useState(photo.shareFriends);
  const [gallery, setGallery] = useState(photo.galleryOptIn);

  async function change(next: { shareFriends?: boolean; gallery?: boolean }) {
    if (busy) return;
    const before = { friends, gallery };
    if (next.shareFriends !== undefined) setFriends(next.shareFriends);
    if (next.gallery !== undefined) setGallery(next.gallery);
    setBusy(true);
    try {
      await setPhotoSharing(photo.id, next);
      invalidate('photos');
    } catch (e) {
      setFriends(before.friends);
      setGallery(before.gallery);
      Alert.alert('Could not update', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete() {
    Alert.alert('Delete this photo?', 'It goes for everyone, from the court’s gallery too. The check-in stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deletePhoto(photo.id);
            invalidate('photos');
            onClose();
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : undefined);
          }
        },
      },
    ]);
  }

  const removed = photo.state === 'removed';
  const canGallery =
    !removed && photo.state === 'ready' && photo.kind === 'court' && photo.source === 'camera' && photo.galleryState !== 'rejected';
  return (
    <PhotoViewer
      photo={photo}
      bucket={PHOTO_BUCKET}
      label={photoLabel(photo.kind, courtName)}
      caption={photoStatus({ ...photo, shareFriends: friends })}
      onClose={onClose}>
      {removed ? null : (
        <>
          <SwitchRow
            label={SHARE_FRIENDS.label}
            detail={SHARE_FRIENDS.detail}
            value={friends}
            onChange={(v) => void change({ shareFriends: v })}
            testID="photo-share-friends"
          />
          {canGallery ? (
            <SwitchRow
              label={SHARE_GALLERY.label}
              detail={SHARE_GALLERY.detail}
              value={gallery}
              onChange={(v) => void change({ gallery: v })}
              testID="photo-share-gallery"
            />
          ) : null}
          <TextButton label="Delete this photo" onPress={confirmDelete} testID="photo-delete" />
        </>
      )}
    </PhotoViewer>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.one },
  centered: { alignItems: 'center' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.two },
});
