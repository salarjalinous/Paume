import { getAnalytics } from '@/lib/analytics';

/**
 * Remote kill switch for the Social tab (docs/specs/app-structure.md section 12).
 * If the social safety tasks miss Jan 3, Salar turns on the PostHog flag
 * `hide-social-tab` and the tab disappears on next launch, no app update needed.
 * Default: shown. A flag that fails to load leaves the tab as it was.
 */
export const HIDE_SOCIAL_FLAG = 'hide-social-tab';

export function isSocialTabVisible(flagValue: boolean | string | undefined): boolean {
  return !(flagValue === true || flagValue === 'true');
}

export function readSocialTabVisible(): boolean {
  return isSocialTabVisible(getAnalytics()?.getFeatureFlag(HIDE_SOCIAL_FLAG));
}

export function onSocialFlagChange(cb: (visible: boolean) => void): () => void {
  const client = getAnalytics();
  if (!client) return () => {};
  return client.onFeatureFlags(() => cb(readSocialTabVisible()));
}
