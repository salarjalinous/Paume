// delete-account: in-app account deletion (App Store 5.1.1(v)).
// Removes the user's court photos (optional gallery photos, a later feature), then the
// auth user. Database rows cascade: profile, check-ins, precise locations, points,
// sessions, attest keys, follows, blocks, muted courts. Court status review items keep
// their evidence with the check-in link cleared.

export interface DeleteDeps {
  userFromRequest(req: Request): Promise<{ id: string } | null>;
  listPhotos(userId: string): Promise<string[]>;
  removePhotos(paths: string[]): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}

export async function handleDelete(req: Request, deps: DeleteDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const user = await deps.userFromRequest(req);
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 });

  const sweep = async () => {
    for (;;) {
      const paths = await deps.listPhotos(user.id);
      if (paths.length === 0) return;
      if (paths.some((p) => !p.startsWith(`${user.id}/`))) {
        throw new Error('refusing to delete outside the user folder');
      }
      await deps.removePhotos(paths);
    }
  };
  // Photos first, then the user, then once more for a photo that landed meanwhile.
  await sweep();
  await deps.deleteUser(user.id);
  await sweep();
  return Response.json({ deleted: true });
}
