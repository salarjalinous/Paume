import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Guards the icon and splash config: every referenced asset exists at the size iOS, Android and
// the splash plugin expect, and the opaque icons carry no alpha channel (App Store rule).
const appDir = join(__dirname, '..');
const config = JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')).expo;

/** Width, height and PNG color type (2 = RGB, 6 = RGBA) from the IHDR chunk. */
function png(relPath: string) {
  const file = join(appDir, relPath);
  expect(existsSync(file)).toBe(true);
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

describe('app icon config', () => {
  it('gives iOS light, dark and tinted 1024 PNGs, light and tinted without alpha', () => {
    const icon = config.ios.icon;
    expect(Object.keys(icon).sort()).toEqual(['dark', 'light', 'tinted']);
    for (const key of ['light', 'dark', 'tinted']) {
      const { width, height } = png(icon[key]);
      expect([width, height]).toEqual([1024, 1024]);
    }
    expect(png(icon.light).colorType).toBe(2);
    expect(png(icon.tinted).colorType).toBe(2);
    expect(png(config.icon).colorType).toBe(2);
  });

  it('no longer ships the template Icon Composer bundle', () => {
    expect(JSON.stringify(config)).not.toContain('expo.icon');
    expect(existsSync(join(appDir, 'assets/expo.icon'))).toBe(false);
  });

  it('keeps the Android adaptive icon layers at their sizes on chalk paper', () => {
    const a = config.android.adaptiveIcon;
    expect(a.backgroundColor).toBe('#F6F3EC');
    expect(png(a.foregroundImage)).toMatchObject({ width: 512, height: 512, colorType: 6 });
    expect(png(a.backgroundImage)).toMatchObject({ width: 512, height: 512 });
    expect(png(a.monochromeImage)).toMatchObject({ width: 432, height: 432, colorType: 6 });
  });

  it('always opens light: a chalk splash with a transparent mark, no dark variant', () => {
    // Founder decision 2026-12-15: light by default, Dark is a choice in settings.
    expect(config.userInterfaceStyle).toBe('light');
    const splash = config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen')[1];
    expect(splash.backgroundColor).toBe('#F6F3EC');
    expect(splash.dark).toBeUndefined();
    const { width, height, colorType } = png(splash.image);
    expect(width).toBe(splash.imageWidth * 3);
    expect(height).toBe(width);
    expect(colorType).toBe(6);
  });

  it('has a web favicon', () => {
    expect(png(config.web.favicon)).toMatchObject({ width: 48, height: 48 });
  });
});
