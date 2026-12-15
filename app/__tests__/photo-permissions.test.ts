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

  it('removes audio recording and background location from the Android manifest', () => {
    expect(removed('android.permission.RECORD_AUDIO')).toBe(true);
    expect(requested('android.permission.RECORD_AUDIO')).toBe(false);
    expect(removed('android.permission.ACCESS_BACKGROUND_LOCATION')).toBe(true);
    expect(requested('android.permission.ACCESS_BACKGROUND_LOCATION')).toBe(false);
  });
});
