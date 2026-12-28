import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import { createElement } from "react";
import { Alert, Text } from "react-native";

import ProfileScreen from "@/app/(tabs)/profile";
import CourtScreen from "@/app/court/[id]";
import LogSessionScreen from "@/app/log";
import { setAnalyticsClientForTests } from "@/lib/analytics";
import type { MyCheckin, MyRecord } from "@/lib/checkin/mine";
import { clearCourtCacheForTests, rememberCourts } from "@/lib/courts/cache";
import type { Court } from "@/lib/courts/types";
import { resetRefreshForTests } from "@/lib/data/refresh";
import { monthValue, nowMonth, stepMonth } from "@/lib/logged/logged";
import { clearVenuesForTests, type CourtVenueRow } from "@/lib/venues/api";

import { expectNoPlace } from "./support/analytics";

// Logged sessions (docs/specs/logged-sessions.md): "I've played here before" on the court
// page, "Add a court you've played" from Stadium, the logged record in Stadium (outline
// stamp, "Logged, not checked in", "12 checked in, 5 logged"), a check-in superseding a
// logged entry, and goals, streak and points ignoring logged sessions.

const OUTDOOR = "00000000-0000-4000-8000-000000000001";
const BUBBLE = "00000000-0000-4000-8000-000000000002";
const LONE = "00000000-0000-4000-8000-000000000003";
const SCHOOL = "00000000-0000-4000-8000-000000000004";
const BRONX = "00000000-0000-4000-8000-000000000005";
const VENUE = "00000000-0000-4000-8000-0000000000aa";

type Row = {
  id: string;
  court_id: string;
  played_on: string | null;
  note: string | null;
  created_at: string;
  courts: {
    name: string;
    surfaces: string[];
    borough: string | null;
    venue_id: string | null;
    venues: { name: string } | null;
  };
};

/** The fake database: the signed-in player's logged_sessions rows, and every write the app sent. */
const mockDb = {
  rows: [] as Row[],
  writes: [] as { op: string; args: unknown[] }[],
  venues: [] as CourtVenueRow[],
  insertError: null as null | { code: string; message: string },
  search: [] as Court[],
};
// The record as the server answers it (check-ins and points).
const mockRecord: { checkins: MyCheckin[]; points: number } = {
  checkins: [],
  points: 0,
};

jest.mock("@/lib/supabase", () => {
  const loggedTable = () => {
    const filters: { col: string; vals: unknown[] }[] = [];
    let op = "select";
    const run = () => {
      if (op === "select") return { data: mockDb.rows, error: null };
      mockDb.writes.push({ op, args: [...filters] });
      const hit = (r: Row) =>
        filters.every((f) =>
          f.vals.includes((r as unknown as Record<string, unknown>)[f.col]),
        );
      if (op === "delete") mockDb.rows = mockDb.rows.filter((r) => !hit(r));
      return { data: null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      limit: () => q,
      in: (col: string, vs: unknown[]) => (filters.push({ col, vals: vs }), q),
      delete: () => ((op = "delete"), q),
      insert: async (value: {
        court_id: string;
        played_on: string | null;
        note: string | null;
      }) => {
        mockDb.writes.push({ op: "insert", args: [value] });
        if (mockDb.insertError)
          return { data: null, error: mockDb.insertError };
        mockDb.rows = [
          {
            id: `row-${mockDb.rows.length + 1}`,
            ...value,
            created_at: new Date().toISOString(),
            courts: {
              name: "Lone courts",
              surfaces: ["hard"],
              borough: "Queens",
              venue_id: null,
              venues: null,
            },
          },
          ...mockDb.rows,
        ];
        return { data: null, error: null };
      },
      then: (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  };
  const client = {
    from: (table: string) => {
      if (table === "logged_sessions") return loggedTable();
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "court_venues") {
        const ids = args.p_court_ids as string[];
        const asked = new Set(
          mockDb.venues
            .filter((v) => ids.includes(v.id))
            .map((v) => v.venue_id),
        );
        return {
          data: mockDb.venues.filter((v) => asked.has(v.venue_id)),
          error: null,
        };
      }
      return { data: [], error: null };
    },
  };
  return { getSupabase: () => client };
});

const auth: { session: unknown; profile: unknown } = {
  session: null,
  profile: null,
};
jest.mock("@/lib/auth/session", () => ({ useSession: () => auth.session }));
jest.mock("@/lib/auth/profile", () => ({
  useProfile: () => ({ profile: auth.profile, reload: () => {} }),
}));
jest.mock("@/lib/checkin/mine", () => ({
  ...jest.requireActual("@/lib/checkin/mine"),
  useMyRecord: (): MyRecord => ({
    mode: "mine",
    checkins: mockRecord.checkins,
    points: mockRecord.points,
    error: null,
  }),
}));
jest.mock("@/lib/courts/search", () => ({
  ...jest.requireActual("@/lib/courts/search"),
  searchCourts: async () => mockDb.search,
}));
jest.mock("@/lib/ranking/store", () => ({
  loadRanking: async () => [],
  saveRanking: async () => {},
}));
jest.mock("@/lib/ranking/set-aside", () => ({ loadSetAside: async () => [], setAsideForLater: async () => {} }));
jest.mock("@/hooks/use-court-summary", () => {
  const summary = () =>
    jest.requireActual("@/lib/courts/summary").EMPTY_SUMMARY;
  return {
    useCourtSummary: summary,
    useCourtSummaryState: () => ({ data: summary(), loaded: true }),
  };
});
jest.mock("@/lib/courts/access", () => ({
  ...jest.requireActual("@/lib/courts/access"),
  loadCourtAccess: async () => null,
}));
jest.mock("@/lib/courts/brief", () => ({
  ...jest.requireActual("@/lib/courts/brief"),
  loadCourtBrief: async () => null,
}));
jest.mock("@/lib/google/places", () => ({
  ...jest.requireActual("@/lib/google/places"),
  loadGooglePlace: async () => null,
}));

const court = (
  id: string,
  name: string,
  extra: Partial<Court> = {},
): Court => ({
  id,
  name,
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 7,
  surfaces: ["hard"],
  indoor: false,
  lit: false,
  access: "permit",
  status: "open",
  reviewStatus: "approved",
  inSeason: true,
  borough: "Brooklyn",
  bookingUrl: null,
  sourceName: "nyc_parks",
  sourceUrl: null,
  sourceLicense: "NYC Open Data",
  ...extra,
});

const outdoor = court(OUTDOOR, "McCarren Park", { inSeason: false });
const bubble = court(BUBBLE, "McCarren Tennis Center", {
  indoor: true,
  access: "pay_and_play",
});
const lone = court(LONE, "Lone courts", {
  borough: "Queens",
  access: "public",
});
const school = court(SCHOOL, "Lone High School", { access: "school" });

const venueRow = (c: Court): CourtVenueRow => ({
  id: c.id,
  name: c.name,
  latitude: c.location.latitude,
  longitude: c.location.longitude,
  court_count: c.courtCount,
  surfaces: c.surfaces,
  indoor: c.indoor,
  lit: c.lit,
  access: c.access,
  status: c.status,
  review_status: c.reviewStatus,
  in_season: c.inSeason,
  borough: c.borough,
  booking_url: null,
  source_name: c.sourceName,
  source_url: null,
  source_license: c.sourceLicense,
  venue_id: VENUE,
  venue_name: "McCarren Tennis Center",
  season_open_md: null,
  season_close_md: null,
});

const loggedRow = (
  id: string,
  courtId: string,
  extra: Partial<Row> = {},
): Row => ({
  id,
  court_id: courtId,
  played_on: null,
  note: null,
  created_at: "2026-12-10T10:00:00Z",
  courts:
    courtId === LONE
      ? {
          name: "Lone courts",
          surfaces: ["hard"],
          borough: "Queens",
          venue_id: null,
          venues: null,
        }
      : courtId === BRONX
        ? {
            name: "Bronx courts",
            surfaces: ["clay"],
            borough: "Bronx",
            venue_id: null,
            venues: null,
          }
        : {
            name:
              courtId === BUBBLE ? "McCarren Tennis Center" : "McCarren Park",
            surfaces: ["hard"],
            borough: "Brooklyn",
            venue_id: VENUE,
            venues: { name: "McCarren Tennis Center" },
          },
  ...extra,
});

const verified = (
  courtId: string,
  venueId: string | null,
  borough: string,
): MyCheckin => ({
  id: `k-${courtId}`,
  courtId,
  courtName: "McCarren Park",
  venueId,
  venueName: venueId ? "McCarren Tennis Center" : null,
  surfaces: ["hard"],
  borough,
  indoor: false,
  lit: false,
  access: "permit",
  seasonOpenMd: null,
  playedOn: "2026-12-10",
  checkedInAt: new Date(),
  status: "verified",
  hidden: false,
});

function SignIn() {
  return createElement(Text, { testID: "sign-in-screen" }, "sign in");
}

async function open(path: string) {
  await renderRouter(
    {
      profile: ProfileScreen,
      "court/[id]": CourtScreen,
      log: LogSessionScreen,
      "sign-in": SignIn,
      checkin: () => null,
    },
    { initialUrl: path },
  );
  await flush();
}

/** Lets writes, reloads and re-renders settle. */
async function flush() {
  await act(async () => {});
  await act(async () => {});
}

beforeEach(() => {
  resetRefreshForTests();
  clearCourtCacheForTests();
  clearVenuesForTests();
  rememberCourts([outdoor, bubble, lone, school]);
  mockDb.rows = [];
  mockDb.writes = [];
  mockDb.insertError = null;
  mockDb.search = [];
  mockDb.venues = [venueRow(outdoor), venueRow(bubble)];
  mockRecord.checkins = [];
  mockRecord.points = 0;
  auth.session = { user: { id: "u1" } };
  auth.profile = {
    id: "u1",
    username: "salar",
    memberSince: "2026-12-13T20:00:00Z",
  };
});

describe("court page: I've played here before", () => {
  it('logs the court as "a while ago" by default and goes back, never sending the court to analytics', async () => {
    const capture = jest.fn();
    setAnalyticsClientForTests({ capture, screen: jest.fn(), getFeatureFlag: () => undefined, onFeatureFlags: () => () => {} } as never);
    try {
      await open(`/court/${LONE}`);
      await fireEvent.press(screen.getByTestId("court-log-session"));
      await flush();
      expect(screen.getByTestId("log-form")).toBeTruthy();
      expect(screen.getByTestId("log-court-name")).toHaveTextContent(
        "Lone courts",
      );
      expect(
        screen.getByTestId("log-when-choice-while").props.accessibilityState,
      ).toEqual({ checked: true });
      // Says plainly that it earns nothing.
      expect(screen.getByTestId("log-explain")).toHaveTextContent(
        /earn no points/,
      );

      await fireEvent.press(screen.getByTestId("log-submit"));
      await flush();
      expect(mockDb.writes).toEqual([
        {
          op: "insert",
          args: [{ court_id: LONE, played_on: null, note: null }],
        },
      ]);
      // Back on the court page, which now says it is in the record.
      expect(await screen.findByTestId("court-logged")).toHaveTextContent(
        /logged, not checked in/,
      );
      expect(screen.queryByTestId("court-log-session")).toBeNull();

      expect(JSON.stringify(capture.mock.calls)).not.toContain(LONE);
      const logs = capture.mock.calls
        .filter((c) => c[0] === "session_logged")
        .map((c) => c[1]);
      expect(logs).toEqual([{ dated: false }]);
      for (const p of logs) expectNoPlace(p, [LONE]);
    } finally {
      setAnalyticsClientForTests(undefined);
    }
  });

  it("logs a month and year, never later than this month", async () => {
    await open(`/log?courtId=${LONE}`);
    await fireEvent.press(screen.getByTestId("log-when-choice-month"));
    await flush();
    // Starts at this month: nothing later can be picked.
    expect(
      screen.getByTestId("log-month-later").props.accessibilityState,
    ).toEqual({ disabled: true });
    expect(
      screen.getByTestId("log-year-later").props.accessibilityState,
    ).toEqual({ disabled: true });
    await fireEvent.press(screen.getByTestId("log-month-earlier"));
    await fireEvent.press(screen.getByTestId("log-month-earlier"));
    await fireEvent.press(screen.getByTestId("log-year-earlier"));
    await fireEvent.changeText(
      screen.getByTestId("log-note-input"),
      "Summer league",
    );
    await fireEvent.press(screen.getByTestId("log-submit"));
    await flush();
    const now = new Date();
    const expected = monthValue(
      stepMonth(stepMonth(nowMonth(now), -2, now), -12, now),
    );
    expect(mockDb.writes).toEqual([
      {
        op: "insert",
        args: [{ court_id: LONE, played_on: expected, note: "Summer league" }],
      },
    ]);
  });

  it("shows the daily limit in words and stays on the form", async () => {
    mockDb.insertError = {
      code: "54000",
      message: "too many logged_session attempts",
    };
    await open(`/log?courtId=${LONE}`);
    await fireEvent.press(screen.getByTestId("log-submit"));
    await flush();
    expect(screen.getByTestId("log-error")).toHaveTextContent(
      "You have added a lot of courts today. Try again tomorrow.",
    );
    expect(screen.getByTestId("log-form")).toBeTruthy();
  });

  it("is not offered at a school, and a school cannot be logged by link", async () => {
    await open(`/court/${SCHOOL}`);
    expect(screen.queryByTestId("court-log-session")).toBeNull();
    await open(`/log?courtId=${SCHOOL}`);
    expect(screen.getByTestId("log-cannot")).toBeTruthy();
    expect(screen.queryByTestId("log-submit")).toBeNull();
  });

  it("signed out, opens sign-in and logs nothing", async () => {
    auth.session = null;
    auth.profile = null;
    await open(`/court/${LONE}`);
    await fireEvent.press(screen.getByTestId("court-log-session"));
    await flush();
    expect(await screen.findByTestId("sign-in-screen")).toBeTruthy();
    expect(mockDb.writes).toEqual([]);
  });
});

describe("Stadium: Add a court you've played", () => {
  it("picks a court by search, offering only courts that can be logged", async () => {
    mockDb.search = [lone, school];
    await open("/profile");
    await fireEvent.press(screen.getByTestId("profile-empty-log"));
    await flush();
    expect(screen.getByTestId("log-court-picker")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("log-court-search"), "Lone");
    expect(
      await screen.findByTestId(`log-court-${LONE}`, {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(screen.queryByTestId(`log-court-${SCHOOL}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`log-court-${LONE}`));
    await flush();
    await fireEvent.press(screen.getByTestId("log-submit"));
    await flush();
    expect(mockDb.writes).toEqual([
      { op: "insert", args: [{ court_id: LONE, played_on: null, note: null }] },
    ]);
  });
});

describe("Stadium record", () => {
  it('marks logged courts, counts "1 checked in, 1 logged", and a check-in at the venue supersedes a logged entry', async () => {
    mockDb.rows = [
      loggedRow("a", LONE, { played_on: "2024-03-01", note: "Guest of Sam" }),
      // Logged at the bubble, then checked in at the outdoor row of the same venue.
      loggedRow("b", BUBBLE, { played_on: "2019-06-01" }),
    ];
    mockRecord.checkins = [verified(OUTDOOR, VENUE, "Brooklyn")];
    mockRecord.points = 10;
    await open("/profile");

    const section = within(screen.getByTestId("stadium-logged"));
    expect(section.getByTestId(`stadium-logged-${LONE}`)).toBeTruthy();
    expect(
      section.getByTestId(`stadium-logged-stamp-${LONE}`, {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    expect(
      section.getByText("Logged, not checked in · March 2024"),
    ).toBeTruthy();
    expect(section.getByText("Guest of Sam")).toBeTruthy();
    expect(section.queryByTestId(`stadium-logged-${BUBBLE}`)).toBeNull();

    // Two places played: one checked in, one logged.
    expect(
      within(screen.getByTestId("profile-figures")).getByText("2"),
    ).toBeTruthy();
    expect(screen.getByTestId("profile-courts-split")).toHaveTextContent(
      "Courts played: 1 checked in, 1 logged",
    );
    // Check-ins, streak and points are the check-in's alone.
    expect(screen.getByTestId("profile-stats")).toHaveTextContent(
      "1-week streak, 1 check-in, 10 points",
    );
    // The checked-in venue is under "Your courts"; the logged one is not.
    expect(
      within(screen.getByTestId("profile-courts")).queryByText("Lone courts"),
    ).toBeNull();
  });

  it("goals, streak, points and surfaces ignore logged sessions", async () => {
    // Logged courts in two boroughs and on clay, no check-ins.
    mockDb.rows = [
      loggedRow("a", LONE, { played_on: "2024-03-01" }),
      loggedRow("c", BRONX),
    ];
    await open("/profile");
    expect(screen.getByTestId("profile-courts-split")).toHaveTextContent(
      "Courts played: 0 checked in, 2 logged",
    );
    expect(screen.getByTestId("profile-stats")).toHaveTextContent(
      "0-week streak, 0 check-ins, 0 points",
    );
    expect(screen.getByTestId("goal-boroughs-progress")).toHaveTextContent(
      "0 of 5",
    );
    expect(screen.getByTestId("goal-surfaces-progress")).toHaveTextContent(
      "0 of 4",
    );
    expect(screen.queryByTestId("goal-boroughs-tick")).toBeNull();
    // Surfaces played stays on check-ins: no tiles without one.
    expect(screen.queryByTestId("profile-stadium")).toBeNull();
    // The first-check-in prompt still shows: nothing was checked in.
    expect(screen.getByTestId("profile-empty")).toBeTruthy();
  });

  it("removes a logged court and every row behind it, after a confirm", async () => {
    mockDb.rows = [
      loggedRow("a", LONE),
      loggedRow("a2", LONE, { played_on: "2020-01-01" }),
    ];
    const alert = jest
      .spyOn(Alert, "alert")
      .mockImplementation((_t, _m, buttons) => {
        buttons?.find((b) => b.text === "Remove")?.onPress?.();
      });
    try {
      await open("/profile");
      await fireEvent.press(
        screen.getByTestId(`stadium-logged-remove-${LONE}`),
      );
      await flush();
      expect(mockDb.writes).toEqual([
        { op: "delete", args: [{ col: "id", vals: ["a", "a2"] }] },
      ]);
      expect(screen.queryByTestId("stadium-logged")).toBeNull();
    } finally {
      alert.mockRestore();
    }
  });
});
