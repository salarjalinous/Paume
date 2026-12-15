/** The tab the app opens on (docs/decisions.md, Home replaces the Check in tab). */
export const HOME_PATH = '/home';

const HOSTED = /^(https?|exps?):$/i;

/**
 * True when a launch URL points at the app's root: a plain launch from the home screen
 * (`paume:///`), `paume://`, or `/`. Every other path is a deep link and is left alone.
 * Custom schemes carry the path where a host would be (`paume://checkin` is `/checkin`);
 * web and Expo Go URLs carry a real host, and Expo Go adds a `/--` prefix.
 */
export function isAppRootUrl(url: string): boolean {
  const s = url.trim().split(/[?#]/)[0];
  const m = /^([a-z][a-z0-9+.-]*:)\/\/(.*)$/i.exec(s);
  let path = m ? m[2] : s;
  if (m && HOSTED.test(m[1])) path = path.replace(/^[^/]*/, '');
  path = path.replace(/^\/--(?=\/|$)/, '');
  return path === '' || path === '/';
}

/**
 * Where a native launch goes. The map keeps the index route (`/`), so a plain launch is
 * sent to Home; deep links, and links that arrive while the app is open, are unchanged.
 */
export function launchPath(path: string, initial: boolean): string {
  return initial && isAppRootUrl(path) ? HOME_PATH : path;
}
