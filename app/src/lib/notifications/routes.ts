import type { Href } from 'expo-router';

import { hitHref } from '@/lib/hits/routes';

const HIT = /^\/h\/([A-Za-z0-9]{12})$/;
const COURT = /^\/court\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const RATE = /^\/rate\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * Where tapping a notification goes. The server sends `data.url`, one of /friends,
 * /home, /seasons, /permit, /h/<code>, /court/<id> or /rate/<check-in id>
 * (notification_outbox and push-send check the same shapes). Anything else, including a
 * full URL, opens nothing.
 */
export function notificationHref(data: unknown): Href | null {
  const url = data && typeof data === 'object' ? (data as { url?: unknown }).url : undefined;
  if (typeof url !== 'string') return null;
  if (url === '/friends') return '/friends';
  if (url === '/home') return '/home';
  if (url === '/seasons') return '/seasons' as Href;
  if (url === '/permit') return '/permit' as Href;
  const hit = HIT.exec(url);
  if (hit) return hitHref(hit[1]);
  const court = COURT.exec(url);
  if (court) return { pathname: '/court/[id]', params: { id: court[1] } } as unknown as Href;
  const rate = RATE.exec(url);
  if (rate) return { pathname: '/rate/[checkinId]', params: { checkinId: rate[1] } } as unknown as Href;
  return null;
}
