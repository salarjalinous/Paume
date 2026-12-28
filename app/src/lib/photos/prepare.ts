import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { PhotoError } from './api';
import { cleanJpeg, MAX_EDGE } from './clean-jpeg';
import type { PhotoKind, PhotoSource } from './types';

/**
 * From the camera or the library to a file that is safe to send (docs/specs/photos.md section 6,
 * steps 2 and 3): 1600 px on the long edge, JPEG, and nothing in it but the picture. The place,
 * time and phone a photo carries never leave the device; the server strips it again.
 */
export type Prepared = { uri: string; bytes: Uint8Array; width: number; height: number };

/** The bucket takes 2 MB. A photo of clay or leaves can pass it at the usual quality. */
export const MAX_BYTES = 2 * 1024 * 1024;
const QUALITIES = [0.8, 0.6, 0.4];

type Picked = { uri: string; width: number; height: number };

/** Opens the camera or the system picker. Null when the player backs out. */
export async function pickPhoto(kind: PhotoKind, source: PhotoSource): Promise<Picked | null> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false, base64: false };
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync({
          ...options,
          cameraType: kind === 'me' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
        })
      : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? undefined : result.assets?.[0];
  return asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null;
}

async function readBytes(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  return new File(uri).bytes();
}

export async function preparePhoto(picked: Picked): Promise<Prepared> {
  try {
    const context = ImageManipulator.manipulate(picked.uri);
    if (Math.max(picked.width, picked.height) > MAX_EDGE) {
      context.resize(picked.width >= picked.height ? { width: MAX_EDGE } : { height: MAX_EDGE });
    }
    const image = await context.renderAsync();
    let last: Prepared | null = null;
    for (const compress of QUALITIES) {
      const saved = await image.saveAsync({ compress, format: SaveFormat.JPEG });
      const clean = cleanJpeg(await readBytes(saved.uri));
      if (last) discard(last.uri);
      last = { uri: saved.uri, ...clean };
      if (clean.bytes.length <= MAX_BYTES) return last;
    }
    if (last) discard(last.uri);
  } catch {
    // Not a picture we can read, or too small to be one.
  } finally {
    // The picker's copy still has everything the camera wrote in it.
    discard(picked.uri);
  }
  throw new PhotoError('bad_photo');
}

/** Deletes a working copy. Only ever a file in the app's own cache, never one from the library. */
export function discard(uri: string): void {
  if (Platform.OS === 'web') return;
  try {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The system clears the cache on its own.
  }
}
