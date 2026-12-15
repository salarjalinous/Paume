// delete-account: in-app account deletion (App Store 5.1.1(v)).
// Removes the user's files in court-photos, then the auth user. Database rows cascade:
// profile, check-ins, precise locations, points, sessions, attest keys, follows, blocks,
// muted courts, photo rows. Court status review items keep their evidence with the
// check-in link cleared.
//
// Evidence hold (docs/specs/photos.md section 9 item 7 and section 17, S2): a photo that
// is held, has an open report, has an open review item, or was removed by moderation is
// kept. The database moves its row into photo_evidence when the cascade deletes it, and
// this function never removes its two original files. account_evidence_paths(user_id)
// names them before and after the user is deleted. Friends copies and every other file
// go. Gallery copies are queued by the database when their rows cascade and removed by
// photo-sweeper.

export interface DeleteDeps {
  userFromRequest(req: Request): Promise<{ id: string } | null>;
  // court-photos names to keep for this user (account_evidence_paths).
  evidencePaths(userId: string): Promise<string[]>;
  // One page of the user's folder, as full names (`<user_id>/<file>`).
  listPhotos(userId: string, offset: number, limit: number): Promise<string[]>;
  removePhotos(paths: string[]): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}

// Storage list() returns at most this many names per call; remove() takes as many.
export const PAGE = 1000;

export async function handleDelete(req: Request, deps: DeleteDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const user = await deps.userFromRequest(req);
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 });

  const sweep = async () => {
    // Ask first: if this fails, nothing is removed.
    const keep = new Set(await deps.evidencePaths(user.id));
    // List every page before removing anything, so removals cannot shift the offsets.
    const all: string[] = [];
    for (let offset = 0;; offset += PAGE) {
      const page = await deps.listPhotos(user.id, offset, PAGE);
      all.push(...page);
      if (page.length < PAGE) break;
    }
    if (all.some((p) => !p.startsWith(`${user.id}/`))) {
      throw new Error('refusing to delete outside the user folder');
    }
    const doomed = all.filter((p) => !keep.has(p));
    for (let i = 0; i < doomed.length; i += PAGE) {
      await deps.removePhotos(doomed.slice(i, i + PAGE));
    }
  };
  // Files first, then the user, then once more for a file that landed meanwhile.
  await sweep();
  await deps.deleteUser(user.id);
  await sweep();
  return Response.json({ deleted: true });
}
