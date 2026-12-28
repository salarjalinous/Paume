import { signedUrls } from '@/lib/photos/api';
import type { PhotoKind, PhotoSource, PhotoState } from '@/lib/photos/types';

import { modRpc } from './api';

/**
 * The photo queue (docs/specs/photos.md section 7): photos screening held, photos people
 * reported, and court photos waiting for the gallery. mod_photos and mod_photo_decide check the
 * caller is a moderator, record every decision, and refuse one that does not fit the photo.
 */
export type ModPhoto = {
  photo_id: string;
  queued_at: string;
  held: boolean;
  held_source: string | null;
  held_reason: string | null;
  gallery_waiting: boolean;
  report_reasons: string[];
  court_name: string;
  played_on: string;
  kind: PhotoKind;
  source: PhotoSource;
  state: PhotoState;
  /** False when the server never cleaned and screened it, so it can only be discarded or removed. */
  processed: boolean;
  deleted_by_owner: boolean;
  screen: Record<string, unknown> | null;
  bucket: string;
  full_path: string;
  username: string | null;
  suspended: boolean;
  held_until: string | null;
  removed_before: number;
};

export type PhotoAction =
  'approve_gallery' | 'reject_gallery' | 'release' | 'discard' | 'remove' | 'remove_and_suspend' | 'remove_and_hold';

/** Held or reported: someone or something thought it might break the rules, so it opens on a tap. */
export const isFlagged = (p: ModPhoto) => p.held || p.report_reasons.length > 0;

/** The decisions that fit this photo, the likeliest first. */
export function photoActions(p: ModPhoto): PhotoAction[] {
  const out: PhotoAction[] = [];
  if (isFlagged(p)) {
    if (p.processed || p.state !== 'held') out.push('release');
    if (!p.processed && !p.deleted_by_owner) out.push('discard');
  } else if (p.gallery_waiting) {
    out.push('approve_gallery', 'reject_gallery');
  }
  out.push('remove');
  if (p.username) {
    if (!p.suspended) out.push('remove_and_suspend');
    out.push('remove_and_hold');
  }
  return out;
}

export function photoActionLabel(p: ModPhoto, a: PhotoAction): string {
  switch (a) {
    case 'approve_gallery':
      return 'Approve for the gallery';
    case 'reject_gallery':
      return 'Not for the gallery';
    case 'release':
      return p.deleted_by_owner ? 'Nothing wrong, let it go' : 'Nothing wrong, put it back';
    case 'discard':
      return 'Discard, ask them to add it again';
    case 'remove':
      return 'Take it down';
    case 'remove_and_suspend':
      return 'Take it down and suspend';
    case 'remove_and_hold':
      return 'Child safety: take down, suspend, keep evidence';
  }
}

/** Said before it happens. */
export function photoConfirm(p: ModPhoto, a: PhotoAction): string {
  const who = p.username ?? 'This player';
  switch (a) {
    case 'approve_gallery':
      return 'Everyone will be able to see it on the court’s page, without a name. Check there is no one in it, no license plate, and that it shows this court.';
    case 'reject_gallery':
      return `${who} and friends can still see it.`;
    case 'release':
      if (p.deleted_by_owner) return 'The owner already deleted it. The file goes now.';
      return p.gallery_waiting
        ? 'Friends can see it again. It stays in the queue for the gallery.'
        : 'Friends can see it again, if it is shared with them. Reports on it are closed.';
    case 'discard':
      return 'It never finished processing. It goes, with no mark against the account.';
    case 'remove':
      return p.removed_before > 0
        ? `Nobody sees it again, and ${who} is suspended: this is not the first photo we took down.`
        : `Nobody sees it again, ${who} included. A second one suspends the account.`;
    case 'remove_and_suspend':
      return `Nobody sees it again. ${who} loses Social and their follows end.`;
    case 'remove_and_hold':
      return `Nobody sees it again. ${who} is suspended, and everything tied to the account is kept for a year. Do not save, copy or send the photo. File a CyberTipline report at report.cybertip.org.`;
  }
}

const REASONS: Record<string, string> = {
  child_safety: 'involves someone under 18',
  privacy: 'shows or exposes someone',
  sexual: 'sexual content',
  stalking: 'stalking',
  harassment: 'harassment',
  hate: 'hate or abuse',
  spam: 'spam',
  other: 'something else',
};

/** Why it is here, in a few words. */
export function photoWhy(p: ModPhoto): string {
  const why: string[] = [];
  if (p.report_reasons.length) why.push(`Reported: ${p.report_reasons.map((r) => REASONS[r] ?? r).join(', ')}`);
  if (p.held && !p.report_reasons.length)
    why.push(p.processed ? 'Held by the photo check' : 'Held, never finished processing');
  if (p.gallery_waiting) why.push('Waiting for the gallery');
  return why.join('. ');
}

const LEVELS: Record<string, string> = {
  POSSIBLE: 'possible',
  LIKELY: 'likely',
  VERY_LIKELY: 'very likely',
};

/** What the automatic check saw, only what stood out. "Not checked" when it never ran. */
export function photoScreenLine(p: Pick<ModPhoto, 'screen'>): string {
  if (!p.screen) return 'Not checked automatically';
  const parts = ['adult', 'racy', 'violence', 'medical', 'spoof'].flatMap((k) => {
    const level = LEVELS[String(p.screen?.[k])];
    return level ? [`${k} ${level}`] : [];
  });
  const faces = Number(p.screen.face_count ?? 0);
  if (faces > 0) parts.push(faces === 1 ? '1 face' : `${faces} faces`);
  return parts.length ? `Automatic check: ${parts.join(', ')}` : 'Automatic check: nothing found';
}

export function photoAbout(p: ModPhoto): string {
  const who = p.username ?? 'a deleted account';
  const parts = [
    `${p.kind === 'me' ? `${who} at ${p.court_name}` : `${p.court_name}, by ${who}`}`,
    `played ${p.played_on}`,
  ];
  parts.push(p.source === 'camera' ? 'taken in the app' : 'from the library');
  if (p.deleted_by_owner) parts.push('deleted by its owner');
  if (p.suspended) parts.push('suspended');
  if (p.removed_before > 0) parts.push(`${p.removed_before} taken down before`);
  if (p.held_until) parts.push('account on hold');
  return parts.join(', ');
}

export const loadModPhotos = async (): Promise<ModPhoto[]> => (await modRpc<ModPhoto[] | null>('mod_photos')) ?? [];

/** A link to the photo for this moderator, made only when they ask to see it. */
export async function modPhotoUrl(p: { bucket: string; full_path: string }): Promise<string | null> {
  return (await signedUrls(p.bucket, [p.full_path])).get(p.full_path) ?? null;
}

export async function decidePhoto(id: string, action: PhotoAction): Promise<void> {
  try {
    await modRpc<void>('mod_photo_decide', {
      p_photo_id: id,
      p_action: action,
      p_note: null,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (/not_processed/.test(m)) throw new Error('This photo never finished processing. Discard it instead.');
    if (/file_changed/.test(m)) throw new Error('The file was changed after it was checked. Take it down instead.');
    if (/already removed|not waiting|no such photo/.test(m)) throw new Error('Someone already decided this one.');
    if (/cannot act on yourself/.test(m)) throw new Error('That is your own photo. Ask another moderator.');
    if (/Moderators only/.test(m)) throw e;
    throw new Error('That did not go through. Check your connection and try again.');
  }
}

/**
 * A photo kept after its account was deleted, because it was held, reported or taken down
 * (mod_photo_evidence). It is deleted by itself on keep_until.
 */
export type ModEvidence = {
  photo_id: string;
  court_name: string | null;
  played_on: string | null;
  kind: PhotoKind;
  source: PhotoSource;
  hold_reasons: string[];
  report_reasons: string[];
  screen: Record<string, unknown> | null;
  keep_until: string;
  legal_hold_at: string | null;
  bucket: string;
  full_path: string;
};

export type EvidenceAction = 'release' | 'legal_hold';

/** Nobody decided about it before the account went. */
export const evidenceWaiting = (e: ModEvidence) => !e.legal_hold_at && e.hold_reasons.some((r) => r !== 'removed');

export function evidenceWhy(e: ModEvidence): string {
  if (e.legal_hold_at) return 'Kept for child safety';
  if (e.report_reasons.length) return `Reported: ${e.report_reasons.map((r) => REASONS[r] ?? r).join(', ')}`;
  return evidenceWaiting(e) ? 'Held when the account was deleted' : 'Taken down before the account was deleted';
}

export function evidenceAbout(e: ModEvidence): string {
  const parts = [e.kind === 'me' ? `A player at ${e.court_name ?? 'a court'}` : (e.court_name ?? 'A court')];
  if (e.played_on) parts.push(`played ${e.played_on}`);
  parts.push(`kept until ${e.keep_until.slice(0, 10)}`);
  return parts.join(', ');
}

export const evidenceActionLabel = (a: EvidenceAction): string =>
  a === 'release' ? 'Nothing wrong, delete it' : 'Child safety: keep it for a year';

export const evidenceConfirm = (a: EvidenceAction): string =>
  a === 'release'
    ? 'The photo is deleted for good within minutes. This cannot be undone.'
    : 'It stays for a year and cannot be deleted before then. Do not save, copy or send the photo. File a CyberTipline report at report.cybertip.org.';

/** Those nobody decided about first. */
export async function loadModEvidence(): Promise<ModEvidence[]> {
  const rows = (await modRpc<ModEvidence[] | null>('mod_photo_evidence')) ?? [];
  return [...rows.filter(evidenceWaiting), ...rows.filter((e) => !evidenceWaiting(e))];
}

export async function decideEvidence(id: string, action: EvidenceAction): Promise<void> {
  try {
    await modRpc<void>('mod_evidence_decide', {
      p_photo_id: id,
      p_action: action,
      p_note: null,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (/no such evidence|legal_hold/.test(m)) throw new Error('Someone already decided this one.');
    if (/Moderators only/.test(m)) throw e;
    throw new Error('That did not go through. Check your connection and try again.');
  }
}
