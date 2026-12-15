import {
  meterApplies,
  scaleMetersFor,
  toMetersPayload,
  type RatingContext,
} from "@/lib/ratings/meters";

const outdoorPublic: RatingContext = {
  court: { indoor: false, lit: false, access: "public" },
  night: false,
};
const indoorPaid: RatingContext = {
  court: { indoor: true, lit: true, access: "pay_and_play" },
  night: true,
};

describe("rating meters", () => {
  it("asks lighting only at night on lit courts", () => {
    expect(meterApplies("lighting", outdoorPublic)).toBe(false);
    expect(meterApplies("lighting", { ...outdoorPublic, night: true })).toBe(
      false,
    );
    expect(meterApplies("lighting", indoorPaid)).toBe(true);
    expect(meterApplies("lighting", { ...indoorPaid, night: false })).toBe(
      false,
    );
  });

  it("asks wind and shade only outdoors", () => {
    expect(meterApplies("wind", outdoorPublic)).toBe(true);
    expect(meterApplies("shade", indoorPaid)).toBe(false);
  });

  it("asks booking and value only where play is booked or paid", () => {
    expect(meterApplies("booking", outdoorPublic)).toBe(false);
    expect(meterApplies("value", outdoorPublic)).toBe(false);
    expect(meterApplies("booking", indoorPaid)).toBe(true);
    expect(
      meterApplies("value", {
        ...outdoorPublic,
        court: { ...outdoorPublic.court, access: "permit" },
      }),
    ).toBe(true);
  });

  it("lists the scale meters for a context in sheet order", () => {
    expect(scaleMetersFor(outdoorPublic).map((m) => m.id)).toEqual([
      "surface",
      "nets_lines",
      "cleanliness",
      "wind",
      "shade",
    ]);
    expect(scaleMetersFor(indoorPaid).map((m) => m.id)).toEqual([
      "surface",
      "nets_lines",
      "cleanliness",
      "lighting",
      "booking",
      "value",
    ]);
  });

  it("sends only answered meters that apply, with valid values", () => {
    const payload = toMetersPayload(
      {
        wait: "under_15",
        scales: {
          surface: 4,
          lighting: 5,
          cleanliness: 7,
          nets_lines: 2.5,
          wind: 1,
        },
        amenities: { water: true, parking: false },
      },
      outdoorPublic,
    );
    expect(payload).toEqual({
      wait: "under_15",
      surface: 4,
      wind: 1,
      amenities: { water: true, parking: false },
    });
  });

  it("returns null when nothing was answered", () => {
    expect(toMetersPayload({}, outdoorPublic)).toBeNull();
    expect(toMetersPayload({ scales: { value: 3 } }, outdoorPublic)).toBeNull();
  });
});
