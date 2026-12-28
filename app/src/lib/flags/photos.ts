import { useSyncExternalStore } from 'react';

import { getAnalytics } from '@/lib/analytics';

/**
 * Remote kill switches for photos, checked when the app opens. They only hide screens: the real
 * switches are `photos_enabled` and `gallery_enabled` in the database (docs/specs/photos.md
 * section 4.1), which stop every upload and every read. A flag that fails to load changes nothing.
 */
export const HIDE_PHOTOS_FLAG = 'hide-photos';
export const HIDE_GALLERY_FLAG = 'hide-photo-gallery';

const isOn = (flag: string) => {
  const v = getAnalytics()?.getFeatureFlag(flag);
  return v === true || v === 'true';
};

export const readPhotosVisible = () => !isOn(HIDE_PHOTOS_FLAG);
export const readGalleryVisible = () => readPhotosVisible() && !isOn(HIDE_GALLERY_FLAG);

function subscribe(cb: () => void): () => void {
  return getAnalytics()?.onFeatureFlags(cb) ?? (() => {});
}

export const usePhotosVisible = () => useSyncExternalStore(subscribe, readPhotosVisible, readPhotosVisible);
export const useGalleryVisible = () => useSyncExternalStore(subscribe, readGalleryVisible, readGalleryVisible);
