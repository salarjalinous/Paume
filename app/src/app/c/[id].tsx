import { Redirect, useLocalSearchParams } from 'expo-router';

import { courtHref } from '@/lib/navigation';
import { normalizeCourtId } from '@/lib/share/links';

/**
 * A shared court link (playpaume.com/c/<id> or paume://c/<id>) opens the court page. The
 * court page fetches the court by id and answers "not in the public catalog" for one
 * that is private, removed or unknown, so a link never shows more than the app would.
 * A malformed id goes to Home.
 */
export default function CourtLink() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const courtId = normalizeCourtId(id);
  return <Redirect href={courtId ? courtHref(courtId) : '/home'} />;
}
