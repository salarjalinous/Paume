import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { PHOTO_BUCKET } from '@/lib/photos/api';
import { photoLabel } from '@/lib/photos/copy';
import { confirmBlock, openPhotoReport } from '@/lib/photos/report';
import type { FriendPhoto } from '@/lib/photos/types';
import { feedLine, joinNames, type FeedDay } from '@/lib/social/friends';

import { PhotoThumb } from './photo-thumb';
import { PhotoViewer } from './photo-viewer';

/**
 * A friend's photos under their day in the feed. They arrive with the check-in, two days on, and
 * every one can be reported and its owner blocked. A reported photo leaves this phone at once.
 */
export function FriendPhotos({
  day,
  photos,
  onBlocked,
}: {
  day: FeedDay;
  photos: readonly FriendPhoto[];
  onBlocked: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [reported, setReported] = useState<readonly string[]>([]);
  const shown = photos.filter((p) => !reported.includes(p.id));
  if (!shown.length) return null;
  const open = shown.find((p) => p.id === openId) ?? null;
  const label = (p: FriendPhoto) => photoLabel(p.kind, joinNames(day.places.map((x) => x.name)), day.username);
  return (
    <View style={styles.thumbs}>
      {shown.map((p) => (
        <PhotoThumb
          key={p.id}
          url={p.thumbUrl}
          label={label(p)}
          onPress={() => setOpenId(p.id)}
          testID={`friend-photo-${p.id}`}
        />
      ))}
      {open ? (
        <PhotoViewer
          photo={open}
          bucket={PHOTO_BUCKET}
          label={label(open)}
          caption={feedLine(day)}
          onClose={() => setOpenId(null)}>
          <View>
            <TextButton
              label="Report this photo"
              onPress={() => openPhotoReport(open.id, () => setReported((r) => [...r, open.id]))}
              testID="photo-report"
            />
            <TextButton
              label={`Block ${day.username}`}
              onPress={() =>
                confirmBlock(day.username, () => {
                  setOpenId(null);
                  onBlocked();
                })
              }
              testID="photo-block"
            />
          </View>
        </PhotoViewer>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
