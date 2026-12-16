import { useCallback, useEffect, useMemo, useState } from "react";

import { track } from "@/lib/analytics";
import { useSession } from "@/lib/auth/session";
import { invalidate, useTopicVersion } from "@/lib/data/refresh";
import { addLogged, loadLogged, removeLogged } from "@/lib/logged/api";
import {
  isLogged as isLoggedIn,
  type LoggedSession,
} from "@/lib/logged/logged";

export type LoggedSessions = {
  /** signed-out: nothing is shown and "I've played here before" asks for sign-in. */
  status: "loading" | "signed-out" | "ready";
  /** Newest first, one entry per row. Stadium groups them by venue (`loggedPlaces`). */
  sessions: LoggedSession[];
  error: string | null;
  isLogged: (courtId: string, venueId?: string | null) => boolean;
  /** Logs one session; throws a LogError the screen shows. */
  add: (
    courtId: string,
    playedOn: string | null,
    note: string | null,
  ) => Promise<void>;
  remove: (ids: readonly string[]) => Promise<void>;
};

type Loaded = { userId: string; rows: LoggedSession[]; error: string | null };

/**
 * The signed-in player's logged sessions (docs/specs/logged-sessions.md), for Stadium's
 * record and the court page. Reloads after any log or removal (topic `logged`). Signed out
 * there is nothing, and one account's rows never show after a switch.
 */
export function useLoggedSessions(): LoggedSessions {
  const session = useSession();
  const userId = session?.user.id ?? null;
  const version = useTopicVersion("logged");
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadLogged().then(
      (rows) => live && setLoaded({ userId, rows, error: null }),
      (e: unknown) =>
        live &&
        setLoaded((prev) => ({
          userId,
          rows: prev?.userId === userId ? prev.rows : [],
          error: e instanceof Error ? e.message : String(e),
        })),
    );
    return () => {
      live = false;
    };
  }, [userId, version]);

  const rows = useMemo(
    () => (loaded && loaded.userId === userId ? loaded.rows : []),
    [loaded, userId],
  );

  const add = useCallback(
    async (courtId: string, playedOn: string | null, note: string | null) => {
      if (!userId) return;
      try {
        await addLogged(courtId, playedOn, note);
        // Whether a month was given, never the court or the month (a record of courts can reveal home courts).
        track("session_logged", { dated: playedOn !== null });
      } finally {
        invalidate("logged");
      }
    },
    [userId],
  );

  const remove = useCallback(
    async (ids: readonly string[]) => {
      if (!userId || !ids.length) return;
      const before = rows;
      setLoaded({
        userId,
        rows: before.filter((r) => !ids.includes(r.id)),
        error: null,
      });
      try {
        await removeLogged(ids);
      } catch (e) {
        setLoaded({
          userId,
          rows: before,
          error: e instanceof Error ? e.message : String(e),
        });
      } finally {
        invalidate("logged");
      }
    },
    [rows, userId],
  );

  const status: LoggedSessions["status"] =
    session === undefined
      ? "loading"
      : !userId
        ? "signed-out"
        : loaded?.userId === userId
          ? "ready"
          : "loading";

  return {
    status,
    sessions: rows,
    error: loaded?.userId === userId ? (loaded?.error ?? null) : null,
    isLogged: useCallback((c, v = null) => isLoggedIn(rows, c, v), [rows]),
    add,
    remove,
  };
}
