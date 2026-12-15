import { launchPath } from '@/lib/home/launch';

/**
 * Native launches only (Expo Router's `+native-intent`, docs.expo.dev/router/advanced/native-intent).
 * The launch URL decides the first screen, and `/` is the map, so a plain launch opens Home
 * instead. Never throws: a bad URL keeps its path.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  try {
    return launchPath(path, initial);
  } catch {
    return path;
  }
}
