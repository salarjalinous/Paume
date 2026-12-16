import type { Href } from 'expo-router';

import { hitHref } from '@/lib/hits/routes';

const HIT = /^\/h\/([A-Za-z0-9]{12})$/;
const COURT = /^\/court\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * Where tapping a notification goes. The server sends `data.url`, one of /friends,
 * /home, /h/<code> or /court/<id> (notification_outbox checks the same shapes). Anything
 * else, including a full URL, opens nothing.
 */
export function notificationHref(data: unknown): Href | null {
  const url = data && typeof data === 'object' ? (data as { url?: unknown }).url : undefined;
  if (typeof url !== 'string') return null;
  if (url === '/friends') return '/friends';
  if (url === '/home') return '/home';
  const hit = HIT.exec(url);
  if (hit) return hitHref(hit[1]);
  const court = COURT.exec(url);
  if (court) return { pathname: '/court/[id]', params: { id: court[1] } } as unknown as Href;
  return null;
}
