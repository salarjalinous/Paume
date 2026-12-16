import fs from 'fs';
import path from 'path';

const APP = path.join(__dirname, '..', '..', '..', '..');
const config = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));

type ApiType = { NSPrivacyAccessedAPIType: string; NSPrivacyAccessedAPITypeReasons: string[] };

/** Every PrivacyInfo.xcprivacy an installed iOS library ships, outside examples and tests. */
function libraryManifests(dir = path.join(APP, 'node_modules'), depth = 0, out: string[] = []): string[] {
  if (depth > 6) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'example' || e.name === 'examples' || e.name === '__tests__' || e.name === '.bin') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) libraryManifests(p, depth + 1, out);
    else if (e.name === 'PrivacyInfo.xcprivacy') out.push(p);
  }
  return out;
}

/** The API categories and reasons in a plist, read with a small pattern (the files are flat). */
function declared(xml: string): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  const re = /<key>NSPrivacyAccessedAPIType<\/key>\s*<string>([^<]+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>/g;
  for (const [, type, reasons] of xml.matchAll(re)) {
    const set = m.get(type) ?? new Set<string>();
    for (const [, r] of reasons.matchAll(/<string>([^<]+)<\/string>/g)) set.add(r);
    m.set(type, set);
  }
  return m;
}

describe('iOS privacy manifest (app.json ios.privacyManifests)', () => {
  const manifest = config.expo.ios.privacyManifests;
  const ours = new Map<string, Set<string>>(
    (manifest.NSPrivacyAccessedAPITypes as ApiType[]).map((t) => [t.NSPrivacyAccessedAPIType, new Set(t.NSPrivacyAccessedAPITypeReasons)]),
  );

  it('declares no tracking', () => {
    expect(manifest.NSPrivacyTracking).toBe(false);
    expect(manifest.NSPrivacyTrackingDomains).toEqual([]);
  });

  it('declares the required reasons React Native and the Expo modules use', () => {
    expect([...ours.get('NSPrivacyAccessedAPICategoryUserDefaults')!]).toContain('CA92.1');
    expect([...ours.get('NSPrivacyAccessedAPICategoryFileTimestamp')!]).toContain('C617.1');
    expect([...ours.get('NSPrivacyAccessedAPICategorySystemBootTime')!]).toContain('35F9.1');
    expect([...ours.get('NSPrivacyAccessedAPICategoryDiskSpace')!]).toContain('E174.1');
  });

  it('covers every reason an installed library declares (Apple does not always read static pods)', () => {
    const files = libraryManifests();
    expect(files.length).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const f of files) {
      for (const [type, reasons] of declared(fs.readFileSync(f, 'utf8'))) {
        for (const r of reasons) if (!ours.get(type)?.has(r)) missing.push(`${type} ${r} (${path.relative(APP, f)})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
