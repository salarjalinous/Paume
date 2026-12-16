import { File, Paths } from 'expo-file-system';
import { Share } from 'react-native';

import { buildIcs, type IcsHit } from './ics';

/**
 * "Add to calendar": writes the hit's .ics file to the app cache and opens it in the system
 * preview, which offers Add to Calendar on iPhone and hands it to the calendar app on
 * Android. Falls back to the share sheet where no preview can open it. expo-file-system is
 * already in every build (Expo depends on it), so this needs no new binary.
 */
export async function addHitToCalendar(hit: IcsHit): Promise<void> {
  const file = new File(Paths.cache, `paume-hit-${hit.code}.ics`);
  file.create({ overwrite: true });
  await file.write(buildIcs(hit));
  const mimeType = 'text/calendar';
  if (await file.canPreview({ mimeType }).catch(() => false)) {
    await file.preview({ title: 'Add to calendar', mimeType });
    return;
  }
  await Share.share({ url: file.uri, title: 'Add to calendar' });
}
