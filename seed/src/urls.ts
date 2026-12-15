// URL checks shared by the curated venues and the price lists.

/** Google Maps links are not allowed as sources or booking pages (only place ids may be stored). */
export function isGoogleUrl(url: string): boolean {
  return /(^|\/\/|\.)(google\.[a-z.]+|goo\.gl|g\.page|maps\.app\.goo\.gl)(\/|$|\?)/i.test(url);
}

/** http or https, with a dotted host and no spaces. */
export const isWebUrl = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\/[^\s/]+\.[^\s]+$/.test(u);

/** https only, as the database requires for websites, prices and their sources. */
export const isHttpsUrl = (u: unknown): u is string => typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s]+$/.test(u);
