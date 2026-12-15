import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';

import { CameraPrimer } from '@/components/photos/camera-primer';

/**
 * The camera primer, a modal shown before the first camera permission prompt.
 * A stub for now: the photo sheet (docs/specs/photos.md task 9) will open it and
 * take the photo. Saying no never touches the check-in, and the library picker
 * needs no permission, so "Not now" and a denial both simply close it.
 */
export default function CameraPrimerScreen() {
  const router = useRouter();
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let live = true;
    ImagePicker.getCameraPermissionsAsync()
      .then((p) => {
        if (live && !p.granted && !p.canAskAgain) setBlocked(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function allowCamera() {
    try {
      const p = await ImagePicker.requestCameraPermissionsAsync();
      if (!p.granted && !p.canAskAgain) {
        setBlocked(true);
        return;
      }
    } catch {
      // A failed prompt is the same as "Not now".
    }
    router.back();
  }

  return (
    <CameraPrimer
      blocked={blocked}
      onContinue={allowCamera}
      onOpenSettings={() => Linking.openSettings()}
      onNotNow={() => router.back()}
    />
  );
}
