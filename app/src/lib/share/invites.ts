import { respondFollow, requestFollow, rpc } from '@/lib/social/api';

import { inviteUrl, normalizeInviteCode } from './links';

/**
 * Friend invite links (docs/specs/social-safety.md, "Invite links"). Each player has one
 * random code; https://playpaume.com/u/<code> opens the invite screen. Every call is a
 * database function acting only as the signed-in player, behind the Social gate.
 */

/** What the person opening a link has with its owner. `self` is your own link. */
export type InviteRelation = 'none' | 'pending' | 'accepted' | 'self';
export type InvitePreview = { username: string; relation: InviteRelation };

/** Your invite link, made on first use. */
export async function loadMyInviteLink(): Promise<string> {
  return inviteUrl(await rpc<string>('my_invite_code'));
}

/** A new link; the old one stops working at once. */
export async function rotateInviteLink(): Promise<string> {
  return inviteUrl(await rpc<string>('rotate_invite_code'));
}

/** Who sent the link, or null when it does not work (unknown, replaced, blocked). */
export async function previewInvite(code: string): Promise<InvitePreview | null> {
  const clean = normalizeInviteCode(code);
  if (!clean) return null;
  const rows = await rpc<InvitePreview[]>('invite_preview', { p_code: clean });
  return rows?.[0] ?? null;
}

/**
 * Accepts an invite: asks to follow its owner, marked "invite link", and lets them follow
 * back without another request. Null when the link does not work.
 */
export async function acceptInvite(code: string): Promise<InvitePreview | null> {
  const clean = normalizeInviteCode(code);
  if (!clean) return null;
  const rows = await rpc<InvitePreview[]>('redeem_invite', { p_code: clean });
  return rows?.[0] ?? null;
}

/**
 * One tap on a request from your invite link: approve it, then follow back. The follow
 * back is accepted at once, because they agreed to it when they opened your link.
 */
export async function approveAndFollowBack(username: string): Promise<void> {
  await respondFollow(username, true);
  await requestFollow(username);
}

/** The text that goes with the link in the share sheet. Says what Paume is; nothing about where you play. */
export function inviteShareMessage(username: string | null, url: string): string {
  const who = username ? `${username} on Paume` : 'me on Paume';
  return `Add ${who}, the record of every tennis court you play: ${url}`;
}
