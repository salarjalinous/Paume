#!/usr/bin/env node
// Renders Paume's app icon, splash, and favicon PNGs from the source SVGs in docs/design/icon/.
//
// Run from the repo root after editing an SVG:
//   node scripts/render-icons.mjs
// It needs Playwright with Chromium. If `require('playwright')` fails, run it as
//   npx -y -p playwright@1 node scripts/render-icons.mjs   (then `npx playwright install chromium` once)
//
// Opaque outputs (iOS light and tinted icons, Android background, site icons) come out as RGB PNGs
// with no alpha channel, as the App Store requires. The iOS dark icon carries its own night-green
// background. Splash marks, favicons, and the Android foreground and monochrome layers stay transparent.
// A native icon change only reaches phones in a new build, not an OTA update.
import { createRequire } from 'node:module';
import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (name) => join(root, 'docs/design/icon', name);
const img = (name) => join(root, 'app/assets/images', name);

/** [source svg, output png, size in px, transparent background] */
export const TARGETS = [
  ['icon.svg', img('icon.png'), 1024, false],
  ['icon-dark.svg', img('icon-dark.png'), 1024, false],
  ['icon-tinted.svg', img('icon-tinted.png'), 1024, false],
  ['android-foreground.svg', img('android-icon-foreground.png'), 512, true],
  ['android-background.svg', img('android-icon-background.png'), 512, false],
  ['android-monochrome.svg', img('android-icon-monochrome.png'), 432, true],
  ['splash.svg', img('splash-icon.png'), 228, true],
  ['splash-dark.svg', img('splash-icon-dark.png'), 228, true],
  ['favicon.svg', img('favicon.png'), 48, true],
  ['favicon.svg', join(root, 'site/favicon.png'), 48, true],
  ['icon.svg', join(root, 'site/apple-touch-icon.png'), 180, false],
];

async function main() {
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    console.error('render-icons: Playwright not found. Run: npx -y -p playwright@1 node scripts/render-icons.mjs');
    process.exit(1);
  }
  const browser = await chromium.launch();
  try {
    for (const [svg, out, size, transparent] of TARGETS) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const data = readFileSync(src(svg)).toString('base64');
      await page.setContent(
        `<html><body style="margin:0;background:transparent">` +
          `<img id="i" style="display:block;width:${size}px;height:${size}px" src="data:image/svg+xml;base64,${data}">` +
          `</body></html>`,
      );
      await page.waitForFunction(() => document.getElementById('i').complete);
      await page.screenshot({ path: out, omitBackground: transparent });
      await page.close();
      console.log(`render-icons: ${svg} -> ${out.slice(root.length + 1)} (${size}px)`);
    }
  } finally {
    await browser.close();
  }
  copyFileSync(src('favicon.svg'), join(root, 'site/favicon.svg'));
  console.log('render-icons: favicon.svg -> site/favicon.svg');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
