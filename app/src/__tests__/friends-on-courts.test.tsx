import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import { createElement } from "react";
import { Text } from "react-native";

import SocialScreen from "@/app/(tabs)/social";
import { FriendsHere } from "@/components/court/friends-here";
import { rpc } from "@/lib/social/api";
import {
  courtFriendLine,
  EMPTY_COURT_FRIENDS,
  feedLine,
  joinNames,
  mergeFeed,
  nextCursor,
  parseCourtFriends,
  parseFeed,
  shortDay,
  type FeedDay,
} from "@/lib/social/friends";

jest.mock("@/global.css", () => ({}));
jest.mock("@/lib/supabase", () => ({ getSupabase: () => null }));
jest.mock("@/lib/auth/session", () => ({
  useSession: () => ({ user: { id: "u1" } }),
}));
const mockConnections: { value: unknown[] } = { value: [] };
jest.mock("@/lib/social/api", () => ({
  ...jest.requireActual("@/lib/social/api"),
  useSocialGate: () => ({ gate: "ready", reload: async () => {} }),
  useSocialData: () => ({
    connections: mockConnections.value,
    reload: async () => {},
  }),
  rpc: jest.fn(),
}));

// Court page block ---------------------------------------------------------------

describe("court_friends parsing", () => {
  it("keeps at most 5 friends and the more count, and ignores any ranking field", () => {
    const played = ["a", "b", "c", "d", "e", "f"].map((u) => ({
      username: u,
      last_played_on: "2026-12-12",
      days: 1,
    }));
    expect(parseCourtFriends({ played, more: 4, ranked_top10: 2 })).toEqual({
      played: played
        .slice(0, 5)
        .map((p) => ({
          username: p.username,
          lastPlayedOn: "2026-12-12",
          days: 1,
        })),
      more: 4,
    });
    expect(parseCourtFriends({ played: [], more: 0, ranked_top10: 3 })).toEqual(
      EMPTY_COURT_FRIENDS,
    );
  });

  it("turns anything unexpected into nothing shown", () => {
    expect(parseCourtFriends(null)).toEqual(EMPTY_COURT_FRIENDS);
    expect(parseCourtFriends("nope")).toEqual(EMPTY_COURT_FRIENDS);
    // A time of day, a missing name or a missing count is dropped, never shown.
    expect(
      parseCourtFriends({
        played: [
          { username: "ben", last_played_on: "2026-12-12T15:04:00Z", days: 1 },
          { last_played_on: "2026-12-12", days: 1 },
          { username: "cat", last_played_on: "2026-12-12" },
        ],
      }).played,
    ).toEqual([]);
  });

  it("says day only, with how many days here", () => {
    expect(shortDay("2026-12-12")).toBe("Dec 12");
    expect(
      courtFriendLine({ username: "ben", lastPlayedOn: "2026-12-12", days: 1 }),
    ).toBe("Dec 12");
    expect(
      courtFriendLine({ username: "ben", lastPlayedOn: "2026-01-03", days: 3 }),
    ).toBe("Jan 3, 3 days here");
  });
});

describe("Friends who played here", () => {
  it('lists up to 5 friends with their latest day, then "and N more", and nothing about rankings', async () => {
    await render(
      <FriendsHere
        friends={{
          played: [
            { username: "ben", lastPlayedOn: "2026-12-12", days: 3 },
            { username: "cat", lastPlayedOn: "2026-12-08", days: 1 },
          ],
          more: 2,
        }}
      />,
    );
    expect(screen.getByText("Friends who played here")).toBeTruthy();
    expect(screen.getByTestId("court-friend-ben")).toHaveTextContent(
      "benDec 12, 3 days here",
    );
    expect(screen.getByTestId("court-friend-cat")).toHaveTextContent(
      "catDec 8",
    );
    expect(screen.getByTestId("court-friends-more")).toHaveTextContent(
      "and 2 more",
    );
    expect(screen.queryByText(/top 10/)).toBeNull();
    // Never a time of day, and never a position in anyone's list.
    expect(screen.queryByText(/\d{1,2}:\d{2}/)).toBeNull();
    expect(screen.queryByText(/#\d|number \d|ranks? it \d/i)).toBeNull();
  });

  it('shows no "more" without extra friends', async () => {
    await render(
      <FriendsHere
        friends={{
          played: [{ username: "ben", lastPlayedOn: "2026-12-12", days: 1 }],
          more: 0,
        }}
      />,
    );
    expect(screen.getByTestId("court-friend-ben")).toBeTruthy();
    expect(screen.queryByTestId("court-friends-more")).toBeNull();
  });

  it("renders nothing at all when no friend played here (members clubs and schools answer empty)", async () => {
    await render(<FriendsHere friends={EMPTY_COURT_FRIENDS} />);
    expect(screen.queryByTestId("court-friends")).toBeNull();
  });
});

// Grouped feed -------------------------------------------------------------------

const day = (
  username: string,
  playedOn: string,
  names: string[],
  ids = ["k1"],
): FeedDay => ({
  username,
  playedOn,
  places: names.map((n, i) => ({ courtId: `c-${n}-${i}`, name: n })),
  checkinIds: ids,
});

describe("feed helpers", () => {
  it("writes one line per friend and day", () => {
    expect(joinNames(["A"])).toBe("A");
    expect(joinNames(["A", "B"])).toBe("A and B");
    expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
    expect(
      feedLine(day("sam", "2026-12-12", ["McCarren", "Central Park"])),
    ).toBe("sam played McCarren and Central Park, Dec 12");
  });

  it("parses rows, drops broken ones, pages by the last row and never repeats a day", () => {
    const rows = parseFeed([
      {
        username: "sam",
        played_on: "2026-12-12",
        places: [{ court_id: "c1", name: "McCarren" }],
        checkin_ids: ["k1"],
      },
      {
        username: "sam",
        played_on: "2026-12-12T10:00:00Z",
        places: [{ court_id: "c1", name: "McCarren" }],
      },
      { username: "ann", played_on: "2026-12-11", places: [] },
    ]);
    expect(rows).toEqual([
      {
        username: "sam",
        playedOn: "2026-12-12",
        places: [{ courtId: "c1", name: "McCarren" }],
        checkinIds: ["k1"],
      },
    ]);
    expect(nextCursor(rows)).toEqual({
      beforeDay: "2026-12-12",
      afterUsername: "sam",
    });
    expect(nextCursor([])).toBeNull();
    const a = day("sam", "2026-12-12", ["McCarren"]);
    const b = day("ann", "2026-12-11", ["Central Park"]);
    expect(mergeFeed([a], [a, b])).toEqual([a, b]);
  });
});

const stub = (id: string) =>
  function Stub() {
    return createElement(Text, { testID: id }, id);
  };

function feedRow(
  username: string,
  playedOn: string,
  places: [string, string][],
  ids: string[] = ["k"],
) {
  return {
    username,
    played_on: playedOn,
    places: places.map(([court_id, name]) => ({ court_id, name })),
    checkin_ids: ids,
  };
}

async function openSocial() {
  await renderRouter(
    {
      social: SocialScreen,
      "friends/invite": stub("invite-stub"),
      "court/[id]": stub("court-stub"),
    },
    { initialUrl: "/social" },
  );
  await act(async () => {});
}

describe("Friends tab feed", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnections.value = [
      { username: "ben", kind: "following", since: "2026-12-01T00:00:00Z" },
    ];
  });

  it("groups a friend's day, links each court, and pages to earlier days", async () => {
    const page1 = [
      feedRow(
        "ben",
        "2026-12-12",
        [
          ["c1", "McCarren Park"],
          ["c2", "Central Park"],
        ],
        ["k1", "k2"],
      ),
      ...Array.from({ length: 19 }, (_, i) =>
        feedRow(`f${String(i).padStart(2, "0")}`, "2026-12-11", [
          ["c3", "Sutton East"],
        ]),
      ),
    ];
    const page2 = [feedRow("cat", "2026-12-01", [["c4", "Astoria Park"]])];
    (rpc as jest.Mock).mockImplementation(
      async (fn: string, args: Record<string, unknown>) => {
        if (fn !== "friends_feed") throw new Error(`unexpected ${fn}`);
        return args.p_before_day ? page2 : page1;
      },
    );
    await openSocial();
    expect(rpc).toHaveBeenCalledWith("friends_feed", {
      p_before_day: null,
      p_after_username: null,
      p_limit: 20,
    });
    expect(screen.getByTestId("feed-ben-2026-12-12-line")).toHaveTextContent(
      "ben played McCarren Park and Central Park, Dec 12",
    );
    expect(screen.getByTestId("feed-ben-2026-12-12-court-c1")).toBeTruthy();
    expect(screen.getByTestId("feed-ben-2026-12-12-court-c2")).toBeTruthy();
    expect(screen.queryByText(/\d{1,2}:\d{2}/)).toBeNull();

    await fireEvent.press(screen.getByTestId("social-feed-more"));
    await act(async () => {});
    expect(rpc).toHaveBeenLastCalledWith("friends_feed", {
      p_before_day: "2026-12-11",
      p_after_username: "f18",
      p_limit: 20,
    });
    expect(screen.getByTestId("feed-cat-2026-12-01-line")).toHaveTextContent(
      "cat played Astoria Park, Dec 1",
    );
    // A short page means the end of the 30 days.
    expect(screen.queryByTestId("social-feed-more")).toBeNull();
    expect(screen.getByTestId("social-feed-end")).toHaveTextContent(
      /last 30 days/,
    );
  });

  it("with no friend activity, invites instead of showing a blank list", async () => {
    mockConnections.value = [];
    (rpc as jest.Mock).mockResolvedValue([]);
    await openSocial();
    expect(screen.getByTestId("social-empty")).toHaveTextContent(
      /Invite the people you play with/,
    );
    await fireEvent.press(screen.getByTestId("social-empty-invite"));
    expect(await screen.findByTestId("invite-stub")).toBeTruthy();
  });

  it("with friends but nothing in 30 days, still invites", async () => {
    (rpc as jest.Mock).mockResolvedValue([]);
    await openSocial();
    expect(screen.getByTestId("social-empty")).toHaveTextContent(
      /last 30 days/,
    );
    expect(screen.getByTestId("social-empty-invite")).toHaveTextContent(
      "Invite another friend",
    );
  });

  it("a failed load shows the invite, not an error page or a blank list", async () => {
    (rpc as jest.Mock).mockRejectedValue(new Error("offline"));
    await openSocial();
    expect(screen.getByTestId("social-empty")).toBeTruthy();
  });
});
