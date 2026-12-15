import {
  Colors,
  Radius,
  SurfaceColors,
  SurfaceLineColors,
} from "@/constants/theme";
import { contrastRatio } from "@/lib/color/contrast";

// babel-jest hoists this above the imports; theme.ts pulls in a CSS file.
jest.mock("@/global.css", () => ({}));

describe("Chalk palette", () => {
  it.each(["light", "dark"] as const)(
    "%s text and accent are readable on the background",
    (mode) => {
      const c = Colors[mode];
      expect(contrastRatio(c.text, c.background)).toBeGreaterThanOrEqual(7);
      expect(
        contrastRatio(c.textSecondary, c.background),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.accent, c.background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(["light", "dark"] as const)(
    "%s text on selected surfaces stays readable",
    (mode) => {
      const c = Colors[mode];
      expect(
        contrastRatio(c.text, c.backgroundSelected),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(c.textSecondary, c.backgroundSelected),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("surface markers carry a white count label", () => {
    for (const color of Object.values(SurfaceColors)) {
      expect(contrastRatio("#FFFFFF", color)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("Chalk and Night tokens", () => {
  it.each(["light", "dark"] as const)(
    "%s text on an accent fill is readable",
    (mode) => {
      expect(
        contrastRatio(Colors[mode].onAccent, Colors[mode].accent),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(["light", "dark"] as const)(
    "%s court drawings stand out from the background and cards",
    (mode) => {
      for (const color of Object.values(SurfaceLineColors[mode])) {
        expect(
          contrastRatio(color, Colors[mode].background),
        ).toBeGreaterThanOrEqual(3);
        expect(
          contrastRatio(color, Colors[mode].backgroundElement),
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it.each(["light", "dark"] as const)(
    "%s filled meter steps stand out from empty ones",
    (mode) => {
      expect(
        contrastRatio(Colors[mode].accent, Colors[mode].meterEmpty),
      ).toBeGreaterThanOrEqual(3);
    },
  );

  it("corners are rounded but never pill shaped", () => {
    expect(Radius.control).toBeLessThan(16);
  });
});
