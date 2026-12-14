import { Colors, SurfaceColors } from '@/constants/theme';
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
