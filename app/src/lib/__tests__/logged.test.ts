import type { MyCheckin } from "@/lib/checkin/mine";
import { computeGoals } from "@/lib/goals/goals";
import {
  canLog,
  cleanLoggedNote,
  courtsPlayedLine,
  isLogged,
  loggedPlaces,
  loggedWhen,
  monthValue,
  nowMonth,
  stepMonth,
  type LoggedSession,
} from "@/lib/logged/logged";

// Logged sessions (docs/specs/logged-sessions.md): pure rules for the add flow and Stadium.

const session = (
  id: string,
  courtId: string,
  extra: Partial<LoggedSession> = {},
): LoggedSession => ({
  id,
  courtId,
  courtName: `Court ${courtId}`,
  venueId: null,
  venueName: null,
  surfaces: ["hard"],
  borough: "Queens",
  playedOn: null,
  note: null,
  createdAt: "2026-12-16T10:00:00Z",
  ...extra,
});

const checkin = (
  courtId: string,
  extra: Partial<MyCheckin> = {},
): MyCheckin => ({
  id: `k-${courtId}`,
  courtId,
  courtName: `Court ${courtId}`,
  venueId: null,
  surfaces: ["hard"],
  borough: "Brooklyn",
  playedOn: "2026-12-10",
  checkedInAt: new Date("2026-12-10T15:00:00Z"),
  status: "verified",
  hidden: false,
  ...extra,
});

describe("which courts can be logged", () => {
  it("public, permit, pay and play and members clubs; never schools, private or unknown", () => {
    expect(
      ["public", "permit", "pay_and_play", "members"].every((a) =>
        canLog(a as never),
      ),
    ).toBe(true);
    expect(canLog("school")).toBe(false);
    expect(canLog("private")).toBe(false);
    expect(canLog("unknown")).toBe(false);
    expect(canLog(null)).toBe(false);
  });
});

describe("when", () => {
  it('reads a month as "March 2024" and no month as "A while ago"', () => {
    expect(loggedWhen("2024-03-01")).toBe("March 2024");
    expect(loggedWhen(null)).toBe("A while ago");
  });

  it('stores a month as its first day, and "a while ago" as null', () => {
    expect(monthValue({ year: 2019, month: 6 })).toBe("2019-06-01");
    expect(monthValue(null)).toBeNull();
  });

  it("uses New York time for this month", () => {
    // 2027-01-01 02:00 UTC is still December 31 in New York.
    expect(nowMonth(new Date("2027-01-01T02:00:00Z"))).toEqual({
      year: 2026,
      month: 12,
    });
  });

  it("never steps past this month or before January 1990", () => {
    const now = new Date("2026-12-16T15:00:00Z");
    expect(stepMonth({ year: 2026, month: 12 }, 1, now)).toEqual({
      year: 2026,
      month: 12,
    });
    expect(stepMonth({ year: 2026, month: 3 }, 12, now)).toEqual({
      year: 2026,
      month: 12,
    });
    expect(stepMonth({ year: 2026, month: 1 }, -1, now)).toEqual({
      year: 2025,
      month: 12,
    });
    expect(stepMonth({ year: 1990, month: 5 }, -12, now)).toEqual({
      year: 1990,
      month: 1,
    });
  });

  it("trims notes and keeps them to 140 characters", () => {
    expect(cleanLoggedNote("  Summer   league ")).toBe("Summer league");
    expect(cleanLoggedNote("   ")).toBeNull();
    expect(cleanLoggedNote("a".repeat(200))).toHaveLength(140);
  });
});

describe("logged places in Stadium", () => {
  it('lists one place per venue, newest month first and "a while ago" last', () => {
    const places = loggedPlaces(
      [
        session("1", "park", {
          venueId: "v",
          venueName: "The Park",
          playedOn: "2020-05-01",
        }),
        session("2", "bubble", {
          venueId: "v",
          venueName: "The Park",
          playedOn: "2023-01-01",
          surfaces: ["carpet"],
        }),
        session("3", "lone"),
        session("4", "club", { playedOn: "2024-03-01", note: "Guest of Sam" }),
      ],
      [],
    );
    expect(places.map((p) => p.courtName)).toEqual([
      "Court club",
      "The Park",
      "Court lone",
    ]);
    const park = places[1];
    expect(park.playedOn).toBe("2023-01-01");
    expect(park.sessions).toBe(2);
    expect(park.ids.sort()).toEqual(["1", "2"]);
    expect(park.surfaces).toEqual(["hard", "carpet"]);
    expect(places[0].note).toBe("Guest of Sam");
  });

  it("a verified check-in at the court or its venue supersedes the logged entry; a pending one does not", () => {
    const logged = [
      session("1", "park", { venueId: "v", venueName: "The Park" }),
      session("2", "lone"),
      session("3", "other"),
    ];
    const places = loggedPlaces(logged, [
      checkin("bubble", { venueId: "v" }),
      checkin("lone"),
      checkin("other", { status: "pending" }),
    ]);
    expect(places.map((p) => p.courtId)).toEqual(["other"]);
  });

  it("knows when a court or a row of its venue is already logged", () => {
    const logged = [session("1", "park", { venueId: "v" })];
    expect(isLogged(logged, "park")).toBe(true);
    expect(isLogged(logged, "bubble", "v")).toBe(true);
    expect(isLogged(logged, "lone")).toBe(false);
  });

  it("says how the courts played split", () => {
    expect(courtsPlayedLine(12, 5)).toBe("12 checked in, 5 logged");
  });
});

describe("logged sessions earn nothing", () => {
  it("NYC goals are computed from check-ins only, so logged courts in every borough change nothing", () => {
    // computeGoals takes check-ins only: a logged session cannot be passed in by type, and the
    // record of a player with only logged courts has no check-ins.
    const goals = computeGoals([], new Date("2026-12-16T15:00:00Z"));
    expect(goals.every((g) => g.n === 0 && !g.done)).toBe(true);
  });
});
