import { render, screen } from '@testing-library/react-native';
import fs from 'node:fs';
import path from 'node:path';
import { StyleSheet } from 'react-native';

import { SKETCHES, Sketch, type SketchName } from '@/components/illustrations/sketch';
import { BallYellow, Colors } from '@/constants/theme';

/** Drawings are hidden from screen readers, so queries for them include hidden elements. */
const HIDDEN = { includeHiddenElements: true };

const DIR = path.join(__dirname, '../../assets/images/drawings');
const SRC = path.join(__dirname, '../../../docs/design/drawings');
type ManifestEntry = {
  name: string;
  width: number;
  height: number;
  accent: boolean;
  small: { width: number; height: number };
};
const manifest: ManifestEntry[] = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string) {
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('drawing files', () => {
  it('the app knows every drawing the render script made, at the same sizes', () => {
    expect(Object.keys(SKETCHES).sort()).toEqual(manifest.map((m) => m.name).sort());
    for (const m of manifest) {
      const s = SKETCHES[m.name as SketchName];
      expect({ name: m.name, width: s.width, height: s.height, small: s.small, accent: !!s.accent }).toEqual({
        name: m.name,
        width: m.width,
        height: m.height,
        small: m.small,
        accent: m.accent,
      });
    }
  });

  it('every drawing has its SVG source and PNG layers at 1x, 2x and 3x', () => {
    for (const m of manifest) {
      expect(fs.existsSync(path.join(SRC, `${m.name}.svg`))).toBe(true);
      const layers: [string, { width: number; height: number }][] = [
        [m.name, m],
        [`${m.name}-small`, m.small],
      ];
      if (m.accent) layers.push([`${m.name}-accent`, m]);
      for (const [file, size] of layers) {
        for (const scale of [1, 2, 3]) {
          const suffix = scale === 1 ? '' : `@${scale}x`;
          expect({ file: `${file}${suffix}`, ...pngSize(path.join(DIR, `${file}${suffix}.png`)) }).toEqual({
            file: `${file}${suffix}`,
            width: size.width * scale,
            height: size.height * scale,
          });
        }
      }
    }
  });

  it('small drawings stay ink only: no yellow spot at the small size', () => {
    for (const m of manifest) expect(fs.existsSync(path.join(DIR, `${m.name}-small-accent.png`))).toBe(false);
  });
});

describe('Sketch', () => {
  // Layers in drawing order: the accent (when there is one) under the ink.
  const tints = () =>
    screen.queryAllByTestId(/^art-(accent|ink)$/, HIDDEN).map((i) => StyleSheet.flatten(i.props.style).tintColor);

  it('draws the ink in the theme drawing color with the ball yellow accent under it, hidden from screen readers', async () => {
    await render(<Sketch name="ball-can" testID="art" />);
    const art = screen.getByTestId('art', HIDDEN);
    expect(StyleSheet.flatten(art.props.style)).toMatchObject({ width: 80, height: 99 });
    expect(art.props.accessibilityElementsHidden).toBe(true);
    expect(art.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(tints()).toEqual([BallYellow, Colors.light.drawing]);
  });

  it('the small size is smaller and ink only', async () => {
    await render(<Sketch name="ball-hopper" size="small" testID="art" />);
    expect(StyleSheet.flatten(screen.getByTestId('art', HIDDEN).props.style)).toMatchObject({ width: 50, height: 84 });
    expect(tints()).toEqual([Colors.light.drawing]);
  });

  it('drawings without an accent have one layer', async () => {
    await render(<Sketch name="towel" testID="art" />);
    expect(tints()).toEqual([Colors.light.drawing]);
  });
});
