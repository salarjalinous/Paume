/**
 * @jest-environment node
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Guards the camera and photo library config (docs/specs/photos.md section 9 item 4): the
// image picker plugin carries the approved purpose strings, the microphone stays off, and
// background location and the encryption answer are unchanged.
const appDir = join(__dirname, '..');
const config = JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')).expo;

const CAMERA = 'Paume uses the camera when you choose to take a photo of the court or of yourself at a check-in.';
const PHOTOS = 'Paume shows your photo library only when you choose a photo to add to a check-in.';
const LOCATION =
  'Paume uses your location while the app is open to show courts near you and to confirm you are at the court when you check in.';
const PRECISE = 'Paume uses your precise location only when you check in, to confirm you are at the court.';

type PluginEntry = string | [string, Record<string, unknown>];
const plugins: PluginEntry[] = config.plugins;
const pluginNames = plugins.map((p) => (Array.isArray(p) ? p[0] : p));
const pluginProps = (name: string) => {
  const entry = plugins.find((p) => Array.isArray(p) && p[0] === name) as [string, Record<string, unknown>] | undefined;
  return entry?.[1];
};

describe('app.json photo permissions', () => {
  it('declares expo-image-picker with the approved purpose strings and the microphone off', () => {
    expect(pluginProps('expo-image-picker')).toEqual({
      cameraPermission: CAMERA,
      photosPermission: PHOTOS,
      microphonePermission: false,
    });
  });

  it('lists both photo packages as dependencies; only the picker needs a config plugin', () => {
    const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
    expect(pkg.dependencies['expo-image-picker']).toMatch(/^~58\./);
    expect(pkg.dependencies['expo-image-manipulator']).toMatch(/^~58\./);
    expect(pluginNames).toContain('expo-image-picker');
  });

  it('asks for no microphone anywhere in app.json', () => {
    expect(config.ios.infoPlist?.NSMicrophoneUsageDescription).toBeUndefined();
    expect(config.android.permissions ?? []).not.toContain('android.permission.RECORD_AUDIO');
    for (const p of plugins) {
      if (Array.isArray(p) && 'microphonePermission' in p[1]) expect(p[1].microphonePermission).toBe(false);
    }
  });

  it('keeps background location blocked and the encryption answer false', () => {
    expect(config.android.blockedPermissions).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
    expect(pluginProps('expo-location')).toMatchObject({
      locationAlwaysAndWhenInUsePermission: false,
      isIosBackgroundLocationEnabled: false,
      isAndroidBackgroundLocationEnabled: false,
    });
    expect(config.ios.config.usesNonExemptEncryption).toBe(false);
  });

  it('turns off the Face ID and motion purpose strings Paume does not use', () => {
    expect(pluginProps('expo-secure-store')).toEqual({ faceIDPermission: false });
    expect(pluginProps('expo-location')).toMatchObject({
      locationWhenInUsePermission: LOCATION,
      locationFullAccuracyPermission: PRECISE,
      motionUsagePermission: false,
    });
  });

  it('ties the OTA runtime to the native fingerprint, so an update never reaches a build without its native code', () => {
    expect(config.runtimeVersion).toEqual({ policy: 'fingerprint' });
    expect(config.ios.runtimeVersion).toBeUndefined();
    expect(config.android.runtimeVersion).toBeUndefined();
  });
});

// Runs every config plugin the way prebuild does and reads the native result, so a plugin
// added later that asks for the microphone or background location fails here.
describe('generated native config', () => {
  const introspected = JSON.parse(
    execFileSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
      cwd: appDir,
      encoding: 'utf8',
      // No telemetry or version lookups: the test reads local config only.
      env: { ...process.env, EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  );
  const infoPlist = introspected.ios.infoPlist;
  const podfileProperties: Record<string, string> = introspected._internal.modResults.ios.podfileProperties;
  const manifestPermissions: { 'android:name': string; 'tools:node'?: string }[] =
    introspected._internal.modResults.android.manifest.manifest['uses-permission'].map(
      (p: { $: { 'android:name': string } }) => p.$,
    );
  const removed = (name: string) =>
    manifestPermissions.some((p) => p['android:name'] === name && p['tools:node'] === 'remove');
  const requested = (name: string) =>
    manifestPermissions.some((p) => p['android:name'] === name && p['tools:node'] !== 'remove');

  it('puts the purpose strings in Info.plist and leaves out the microphone', () => {
    expect(infoPlist.NSCameraUsageDescription).toBe(CAMERA);
    expect(infoPlist.NSPhotoLibraryUsageDescription).toBe(PHOTOS);
    expect(infoPlist.NSMicrophoneUsageDescription).toBeUndefined();
    expect(infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription).toBeUndefined();
    expect(infoPlist.UIBackgroundModes ?? []).not.toContain('location');
    expect(infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
  });

  it('writes Paume purpose strings for location and leaves out Face ID and motion', () => {
    expect(infoPlist.NSLocationWhenInUseUsageDescription).toBe(LOCATION);
    expect(infoPlist.NSLocationTemporaryUsageDescriptionDictionary).toEqual({ ExpoLocationFullAccuracy: PRECISE });
    expect(infoPlist.NSFaceIDUsageDescription).toBeUndefined();
    expect(infoPlist.NSMotionUsageDescription).toBeUndefined();
    // Also compiles the motion activity code out of ExpoLocation.
    expect(podfileProperties['expo.location.motionActivityEnabled']).toBe('false');
  });

  // App Review rejects generic purpose strings (guideline 5.1.1): the plugin defaults read
  // "Allow $(PRODUCT_NAME) to ...". Checks every *UsageDescription key, including dictionaries.
  it('has no template text in any purpose string', () => {
    const purposeStrings: [string, string][] = [];
    const collect = (key: string, value: unknown) => {
      if (typeof value === 'string') purposeStrings.push([key, value]);
      else if (value && typeof value === 'object')
        for (const [k, v] of Object.entries(value)) collect(`${key}.${k}`, v);
    };
    for (const [key, value] of Object.entries(infoPlist)) if (/UsageDescription/.test(key)) collect(key, value);

    expect(purposeStrings.length).toBeGreaterThanOrEqual(5);
    for (const [key, text] of purposeStrings) {
      expect({ key, text }).toEqual({ key, text: expect.not.stringContaining('$(PRODUCT_NAME)') });
      expect({ key, text }).toEqual({ key, text: expect.not.stringContaining('Allow ') });
      expect({ key, text }).toEqual({ key, text: expect.not.stringContaining('\u2014') });
    }
  });

  it('removes audio recording and background location from the Android manifest', () => {
    expect(removed('android.permission.RECORD_AUDIO')).toBe(true);
    expect(requested('android.permission.RECORD_AUDIO')).toBe(false);
    expect(removed('android.permission.ACCESS_BACKGROUND_LOCATION')).toBe(true);
    expect(requested('android.permission.ACCESS_BACKGROUND_LOCATION')).toBe(false);
  });
});
