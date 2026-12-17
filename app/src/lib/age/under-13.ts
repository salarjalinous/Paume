import { Alert } from 'react-native';

import { AccountDeletionHeld, deleteAccount, signOut } from '@/lib/auth/profile';
import { UNDER_13_MESSAGE } from '@/lib/social/api';

/**
 * Under 13 (the privacy policy's promise): set_age_band('under_13') already queued the account
 * for deletion (account_deletions); this asks for the deletion now, signs out, and says so
 * plainly. If the call fails (offline, a hold), the phone signs out anyway and the server queue
 * finishes the deletion within minutes. Used by the sign-up age step and the Friends gate.
 */
export async function deleteUnder13Account(): Promise<void> {
  let message = UNDER_13_MESSAGE;
  try {
    await deleteAccount();
  } catch (e) {
    if (e instanceof AccountDeletionHeld) message = e.message;
    await signOut().catch(() => undefined);
  }
  Alert.alert('Paume is for people 13 and over', message);
}
