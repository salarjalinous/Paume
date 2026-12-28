import { Alert } from 'react-native';

import { blockUser, sheet } from '@/lib/social/api';
import { REPORT_THANKS } from '@/lib/social/rules';

import { reportPhoto } from './api';
import { PHOTO_REPORT_REASONS } from './copy';

/** Asks why, sends the report and says what happens next. `onSent` hides the photo here at once. */
export function openPhotoReport(id: string, onSent: () => void): void {
  sheet('Why are you reporting this photo?', PHOTO_REPORT_REASONS.map((r) => r.label), undefined, async (i) => {
    try {
      await reportPhoto(id, PHOTO_REPORT_REASONS[i].value);
      onSent();
      Alert.alert('Report sent', REPORT_THANKS);
    } catch (e) {
      Alert.alert('Report not sent', e instanceof Error ? e.message : undefined);
    }
  });
}

export function confirmBlock(username: string, onBlocked: () => void): void {
  Alert.alert(
    `Block ${username}?`,
    'They will not be able to find you or see your activity, and neither of you will follow the other. They are not told.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          try {
            await blockUser(username);
            onBlocked();
          } catch (e) {
            Alert.alert('Block failed', e instanceof Error ? e.message : undefined);
          }
        },
      },
    ],
  );
}
