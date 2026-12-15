#!/usr/bin/env node
// Renders Paume's spot line drawings (racket, hopper, bag and friends) from the SVG sources in
// docs/design/drawings/ to PNG layers the app tints at runtime with Image tintColor. Dev tool only:
// it is not part of the app build, and the PNGs it writes are committed.
//
// Run from anywhere after editing or adding an SVG:
//   node scripts/render-drawings.js
//   node scripts/render-drawings.js --sheets <dir>   (also writes contact-sheet-light.png and -dark.png)
//
// Each SVG has a viewBox in points, a <g id="ink"> of black strokes and, optionally, a
// <g id="accent"> of black fills (the one spot of ball yellow). For every drawing it writes, to
// app/assets/images/drawings/:
//   <name>.png, <name>@2x.png, <name>@3x.png                 ink only, black on transparent
//   <name>-accent.png, <name>-accent@2x.png, -accent@3x.png  accent only, when the SVG has one
//   <name>-small.png, <name>-small@2x.png, -small@3x.png      the small size: ink only, at 0.6 of the
//                                                            natural size with strokes kept at 1.25 and
//                                                            0.75 pt, so a small drawing is not faint
//   manifest.json                                            name, width, height (pt), accent, small
// 1x is the viewBox size in pixels. The app draws the accent layer under the ink layer, tinting ink
// to the theme's drawing color and accent to ball yellow (#D9E14B).
//
// Needs Playwright with Chromium. It tries require('playwright') and then the copy in
// /opt/node-tools; elsewhere run it as `npx -y -p playwright@1 node scripts/render-drawings.js`.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const SRC = path.join(root, 'docs/design/drawings');
const OUT = path.join(root, 'app/assets/images/drawings');
const SCALES = [1, 2, 3];
/** The small size is this share of the natural size. Its strokes do not shrink with it. */
const SMALL = 0.6;
const SMALL_STROKES = { '1.5': '1.25', '1': '0.75' };

// The app's palette (app/src/constants/theme.ts), for the contact sheets only.
const SHEETS = {
  light: { paper: '#F6F3EC', ink: '#8A8F86', text: '#555B55' },
  dark: { paper: '#0F1A15', ink: '#6F8A78', text: '#A6B1A5' },
};
const BALL_YELLOW = '#D9E14B';

function loadPlaywright() {
  for (const id of ['playwright', '/opt/node-tools/node_modules/playwright']) {
    try {
      return require(id);
    } catch {
      // try the next one
    }
  }
  console.error('render-drawings: Playwright not found. Run: npx -y -p playwright@1 node scripts/render-drawings.js');
  process.exit(1);
}

/** Reads every SVG source: name, size in points, whether it has an accent layer. */
function readDrawings() {
  return fs
    .readdirSync(SRC)
    .filter((f) => f.endsWith('.svg'))
    .sort()
    .map((file) => {
      const svg = fs.readFileSync(path.join(SRC, file), 'utf8');
      const box = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
      if (!box) throw new Error(`${file}: needs viewBox="0 0 <width> <height>"`);
      if (!/<g id="ink"/.test(svg)) throw new Error(`${file}: needs a <g id="ink"> group`);
      return {
        name: path.basename(file, '.svg'),
        width: Number(box[1]),
        height: Number(box[2]),
        accent: /<g id="accent"/.test(svg),
        small: { width: Math.round(Number(box[1]) * SMALL), height: Math.round(Number(box[2]) * SMALL) },
        svg,
      };
    });
}

/** The small size of a drawing: the same SVG drawn smaller with strokes that keep their width. */
function smallSvg(d) {
  return d.svg
    .replace(/(<svg[^>]*?)width="[\d.]+"/, `$1width="${d.small.width}"`)
    .replace(/(<svg[^>]*?)height="[\d.]+"/, `$1height="${d.small.height}"`)
    .replace(/stroke-width="([\d.]+)"/g, (m, w) => `stroke-width="${SMALL_STROKES[w] ?? w}"`);
}

/** One layer of one drawing as a transparent PNG; the other layer is hidden. */
async function renderLayer(page, d, layer, file, small = false) {
  const hide = layer === 'ink' ? '#accent' : '#ink';
  const { width, height } = small ? d.small : d;
  const svg = small ? smallSvg(d) : d.svg;
  const keep = small ? '#ink *{vector-effect:non-scaling-stroke}' : '';
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<html><head><style>html,body{margin:0;background:transparent}svg{display:block}${hide}{display:none}${keep}</style></head>` +
      `<body>${svg}</body></html>`,
  );
  await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width, height } });
}

/** A contact sheet as the app shows the drawings: tinted PNG layers, accent under ink, at natural size. */
async function renderSheet(browser, drawings, theme, file) {
  const c = SHEETS[theme];
  const b64 = (f) => fs.readFileSync(path.join(OUT, f)).toString('base64');
  const layer = (f, color) =>
    `<div class="layer" style="background:${color};-webkit-mask-image:url(data:image/png;base64,${b64(f)});mask-image:url(data:image/png;base64,${b64(f)})"></div>`;
  const font = path.join(root, 'app/node_modules/@expo-google-fonts/hanken-grotesk/400Regular/HankenGrotesk_400Regular.ttf');
  const fontFace = fs.existsSync(font)
    ? `@font-face{font-family:Hanken;src:url(data:font/ttf;base64,${fs.readFileSync(font).toString('base64')})}`
    : '';
  const cells = drawings
    .map(
      (d) =>
        `<figure><div class="art" style="width:${d.width}px;height:${d.height}px">` +
        (d.accent ? layer(`${d.name}-accent@2x.png`, BALL_YELLOW) : '') +
        layer(`${d.name}@2x.png`, c.ink) +
        `</div><figcaption>${d.name}, ${d.width} x ${d.height}</figcaption></figure>`,
    )
    .join('');
  // The app's existing 56 pt ball (components/illustrations/drawings.tsx), for scale.
  const ball =
    `<figure><div class="art" style="width:56px;height:56px"><svg width="56" height="56" viewBox="0 0 56 56">` +
    `<defs><clipPath id="b"><circle cx="28" cy="28" r="27.1"/></clipPath></defs>` +
    `<circle cx="28" cy="28" r="27.1" fill="${BALL_YELLOW}" stroke="#1E2320" stroke-width="1.75"/>` +
    `<g clip-path="url(#b)" fill="none" stroke="#1E2320" stroke-width="1.75">` +
    `<circle cx="-9" cy="28" r="27.1"/><circle cx="65" cy="28" r="27.1"/></g></svg></div>` +
    `<figcaption>ball in the app today, 56</figcaption></figure>`;
  const html =
    `<html><head><style>${fontFace}` +
    `html,body{margin:0;background:${c.paper}}` +
    `body{width:760px;padding:28px 24px 12px;box-sizing:border-box;font-family:Hanken,-apple-system,Helvetica,sans-serif;color:${c.text}}` +
    `main{display:flex;flex-wrap:wrap;align-items:flex-end;gap:28px 16px}` +
    `figure{margin:0;width:226px;display:flex;flex-direction:column;align-items:center}` +
    `.art{position:relative}.layer{position:absolute;inset:0;-webkit-mask-size:100% 100%;mask-size:100% 100%}` +
    `figcaption{margin-top:10px;font-size:11px}` +
    `</style></head><body><main>${cells}${ball}</main></body></html>`;
  const page = await browser.newPage({ viewport: { width: 760, height: 400 }, deviceScaleFactor: 2 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, fullPage: true });
  await page.close();
}

async function main() {
  const sheetsAt = process.argv.indexOf('--sheets');
  const sheetsDir = sheetsAt > -1 ? process.argv[sheetsAt + 1] : null;
  if (sheetsAt > -1 && !sheetsDir) throw new Error('--sheets needs a folder');

  const drawings = readDrawings();
  fs.mkdirSync(OUT, { recursive: true });
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  try {
    for (const scale of SCALES) {
      const context = await browser.newContext({ deviceScaleFactor: scale });
      const page = await context.newPage();
      const suffix = scale === 1 ? '' : `@${scale}x`;
      for (const d of drawings) {
        await renderLayer(page, d, 'ink', path.join(OUT, `${d.name}${suffix}.png`));
        if (d.accent) await renderLayer(page, d, 'accent', path.join(OUT, `${d.name}-accent${suffix}.png`));
        await renderLayer(page, d, 'ink', path.join(OUT, `${d.name}-small${suffix}.png`), true);
      }
      await context.close();
    }
    const manifest = drawings.map(({ name, width, height, accent, small }) => ({ name, width, height, accent, small }));
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    for (const d of drawings) {
      console.log(`render-drawings: ${d.name} ${d.width} x ${d.height} pt${d.accent ? ', with accent' : ''}`);
    }
    if (sheetsDir) {
      fs.mkdirSync(sheetsDir, { recursive: true });
      for (const theme of Object.keys(SHEETS)) {
        const file = path.join(sheetsDir, `contact-sheet-${theme}.png`);
        await renderSheet(browser, drawings, theme, file);
        console.log(`render-drawings: ${file}`);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
