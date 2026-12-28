import { useEffect, useMemo, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { useGalleryVisible, usePhotosVisible } from '@/lib/flags/photos';
import { loadCourtGallery, loadFriendPhotos, loadMyPhotos, loadPhotoOptions } from '@/lib/photos/api';
import type { FriendPhoto, GalleryPhoto, MyPhoto, PhotoOptions } from '@/lib/photos/types';

/** Photos can be added for two days after a check-in (photo_window); older ones are not asked about. */
const ADD_WINDOW_MS = 48 * 60 * 60 * 1000;

export type CheckinPhotos = { photos: MyPhoto[]; options: PhotoOptions | null };
const NONE: CheckinPhotos = { photos: [], options: null };

/**
 * The player's own photos by check-in, and what each recent check-in can still take. Kept per
 * account. A failure shows nothing: photos are extra, and the check-in is safe without them.
 */
export function useMyPhotos(checkins: readonly { id: string; checkedInAt?: Date }[]): (id: string) => CheckinPhotos {
  const userId = useSession()?.user.id ?? null;
  const visible = usePhotosVisible();
  const version = useTopicVersion('photos');
  const ids = checkins.map((c) => c.id).join(',');
  const recent = checkins
    // eslint-disable-next-line react-hooks/purity -- a check-in that ages out while on screen is refused by the server
    .filter((c) => !c.checkedInAt || Date.now() - c.checkedInAt.getTime() < ADD_WINDOW_MS)
    .map((c) => c.id)
    .join(',');
  const [state, setState] = useState<{ userId: string; byCheckin: Map<string, CheckinPhotos> } | null>(null);

  useEffect(() => {
    if (!userId || !visible || !ids) return;
    let live = true;
    const list = ids.split(',');
    Promise.all([
      loadMyPhotos(list.length > 200 ? null : list).catch(() => []),
      loadPhotoOptions(recent ? recent.split(',') : []).catch(() => new Map<string, PhotoOptions>()),
    ]).then(([photos, options]) => {
      if (!live) return;
      const byCheckin = new Map<string, CheckinPhotos>();
      for (const id of list) {
        const own = photos.filter((p) => p.checkinId === id);
        const option = options.get(id) ?? null;
        if (own.length || option) byCheckin.set(id, { photos: own, options: option });
      }
      setState({ userId, byCheckin });
    });
    return () => {
      live = false;
    };
  }, [userId, visible, ids, recent, version]);

  return (id) => (visible && state && state.userId === userId ? (state.byCheckin.get(id) ?? NONE) : NONE);
}

/** Friends' photos by check-in, for the feed. The feed only lists check-ins the player can see. */
export function useFriendPhotos(checkinIds: readonly string[]): Map<string, FriendPhoto[]> {
  const userId = useSession()?.user.id ?? null;
  const visible = usePhotosVisible();
  const version = useTopicVersion('photos');
  const key = checkinIds.join(',');
  const [state, setState] = useState<{ userId: string; photos: FriendPhoto[] } | null>(null);
  useEffect(() => {
    if (!userId || !visible || !key) return;
    let live = true;
    loadFriendPhotos(key.split(',')).then(
      (photos) => live && setState({ userId, photos }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [userId, visible, key, version]);
  return useMemo(() => {
    const out = new Map<string, FriendPhoto[]>();
    if (!visible || !state || state.userId !== userId) return out;
    const shown = new Set(key.split(','));
    for (const p of state.photos) if (shown.has(p.checkinId)) out.set(p.checkinId, [...(out.get(p.checkinId) ?? []), p]);
    return out;
  }, [visible, state, userId, key]);
}

/** A court's public photos. Anyone can see them, signed in or not. */
export function useCourtGallery(courtId: string | null): GalleryPhoto[] {
  const visible = useGalleryVisible();
  const version = useTopicVersion('photos');
  const [state, setState] = useState<{ courtId: string; photos: GalleryPhoto[] } | null>(null);
  useEffect(() => {
    if (!courtId || !visible) return;
    let live = true;
    loadCourtGallery(courtId).then(
      (photos) => live && setState({ courtId, photos }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [courtId, visible, version]);
  return visible && state?.courtId === courtId ? state.photos : [];
}
