import { Colors, DEFAULT_THEME, Radius, SurfaceColors, SurfaceLineColors, ThemeNames, Themes } from '@/constants/theme';
import { contrastRatio } from '@/lib/color/contrast';

// babel-jest hoists this above the imports; theme.ts pulls in a CSS file.
jest.mock('@/global.css', () => ({}));

describe('Chalk palette', () => {
  it.each(['light', 'dark'] as const)('%s text and accent are readable on the background', (mode) => {
    const c = Colors[mode];
    expect(contrastRatio(c.text, c.background)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(c.textSecondary, c.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.accent, c.background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s text on selected surfaces stays readable', (mode) => {
    const c = Colors[mode];
    expect(contrastRatio(c.text, c.backgroundSelected)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.textSecondary, c.backgroundSelected)).toBeGreaterThanOrEqual(4.5);
  });

  it('surface markers carry a white count label', () => {
    for (const color of Object.values(SurfaceColors)) {
      expect(contrastRatio('#FFFFFF', color)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('Chalk and Night tokens', () => {
  it.each(['light', 'dark'] as const)('%s text on an accent fill is readable', (mode) => {
    expect(contrastRatio(Colors[mode].onAccent, Colors[mode].accent)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('%s court drawings stand out from the background and cards', (mode) => {
    for (const color of Object.values(SurfaceLineColors[mode])) {
      expect(contrastRatio(color, Colors[mode].background)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(color, Colors[mode].backgroundElement)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(['light', 'dark'] as const)('%s filled meter steps stand out from empty ones', (mode) => {
    expect(contrastRatio(Colors[mode].accent, Colors[mode].meterEmpty)).toBeGreaterThanOrEqual(3);
  });

  it('corners are rounded but never pill shaped', () => {
    expect(Radius.control).toBeLessThan(16);
  });
});

describe('Themes picked in settings', () => {
  it('offers Clay, Grass, Hard court and Dark, with Clay first and the default', () => {
    expect(ThemeNames).toEqual(['clay', 'grass', 'hardcourt', 'dark']);
    expect(ThemeNames.map((n) => Themes[n].label)).toEqual(['Clay', 'Grass', 'Hard court', 'Dark']);
    expect(DEFAULT_THEME).toBe('clay');
    expect(Themes.clay.colors).toEqual(Colors.light);
    expect(Themes.dark.colors).toEqual(Colors.dark);
  });

  it('Grass and Hard court keep the chalk paper and ink, and change only the accent', () => {
    for (const name of ['grass', 'hardcourt'] as const) {
      const { accent, ...rest } = Themes[name].colors;
      const { accent: clayAccent, ...clayRest } = Colors.light;
      expect(Themes[name].scheme).toBe('light');
      expect(rest).toEqual(clayRest);
      expect(accent).not.toBe(clayAccent);
    }
    expect(Themes.grass.colors.accent).toBe('#36622F');
    expect(Themes.hardcourt.colors.accent).toBe('#2F5D8A');
  });

  // WCAG AA: 4.5:1 for text, 3:1 for large text and controls. Ratios in docs/decisions.md.
  it.each(ThemeNames)('%s meets AA for text, filled buttons and meters', (name) => {
    const c = Themes[name].colors;
    expect(contrastRatio(c.text, c.background)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(c.accent, c.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.accent, c.backgroundElement)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.onAccent, c.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.accent, c.meterEmpty)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(c.accent, c.backgroundSelected)).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['clay', 5.41],
    ['grass', 6.43],
    ['hardcourt', 6.21],
    ['dark', 12.57],
  ] as const)('%s accent on its background is %f:1', (name, ratio) => {
    const c = Themes[name].colors;
    expect(contrastRatio(c.accent, c.background)).toBeCloseTo(ratio, 1);
  });
});
