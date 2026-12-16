import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { FEED_PAGE, loadFriendsFeed, mergeFeed, nextCursor, type FeedDay } from '@/lib/social/friends';

export type FriendsFeed = {
  /** Undefined while the first page loads. */
  days: FeedDay[] | undefined;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
};

/**
 * The Friends tab feed: released activity grouped by friend and day, the last 30 days,
 * a page at a time (friends_feed). Reloads the first page when the tab regains focus.
 */
export function useFriendsFeed(ready: boolean, load = loadFriendsFeed): FriendsFeed {
  const [days, setDays] = useState<FeedDay[] | undefined>(undefined);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Bumped on each reload so a late page from before it is dropped.
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!ready) return;
    const gen = ++generation.current;
    try {
      const page = await load(null, FEED_PAGE);
      if (gen !== generation.current) return;
      setDays(page);
      setHasMore(page.length >= FEED_PAGE);
    } catch {
      if (gen !== generation.current) return;
      setDays([]);
      setHasMore(false);
    }
  }, [ready, load]);

  const loadMore = useCallback(async () => {
    if (!ready || !days?.length || loadingMore) return;
    const gen = generation.current;
    setLoadingMore(true);
    try {
      const page = await load(nextCursor(days), FEED_PAGE);
      if (gen !== generation.current) return;
      setDays((prev) => mergeFeed(prev ?? [], page));
      setHasMore(page.length >= FEED_PAGE);
    } catch {
      // Keep what is shown; the button stays for another try.
    } finally {
      setLoadingMore(false);
    }
  }, [ready, days, loadingMore, load]);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  return { days: ready ? days : undefined, hasMore, loadingMore, loadMore, reload };
}
