import type { MyPhoto, PhotoKind, PhotoNote } from './types';

/**
 * Words for photos (docs/specs/photos.md sections 6 to 9). A photo is always optional: a
 * check-in counts without one, and the library picker works with the camera off.
 */

/** The camera primer, shown before the first camera permission prompt. Nothing to press but Continue (App Store 5.1.1). */
export const CAMERA_PRIMER = {
  title: 'Use the camera',
  body: 'Take a photo of the court, or of you at the court. It is optional: your check-in counts without one.',
  next: 'Paume asks to use the camera next. If you say no, you can still choose a photo from your library.',
  continue: 'Continue',
} as const;

/** Shown instead when the camera was turned off and the system will not ask again. */
export const CAMERA_BLOCKED = {
  title: 'The camera is off',
  body: 'You can still choose a photo from your library. To take one with Paume, turn on the camera in Settings.',
  openSettings: 'Open Settings',
  back: 'Back',
} as const;

export const PHOTO_KINDS: readonly { id: PhotoKind; label: string }[] = [
  { id: 'court', label: 'The court' },
  { id: 'me', label: 'Me at the court' },
];

export const PEOPLE_NOTE = 'Only include people who are happy to be in it.';
export const VENUE_FORBIDS = 'This venue asks players not to take photos.';
export const SHARE_FRIENDS = {
  label: 'Friends can see this',
  detail: 'Two days after you play, like the check-in.',
} as const;
export const SHARE_GALLERY = {
  label: 'Share to the court’s gallery',
  detail: 'Without your name, after a person has looked at it. No people in the photo.',
} as const;

/** What the player reads once the photo is in. `ok` depends on what they chose. */
export function resultLine(note: PhotoNote, choice: { shareFriends: boolean; gallery: boolean }): string {
  if (note === 'held_for_review') return 'Only you can see this until we’ve had a look.';
  if (note === 'face_found') {
    const line = 'We spotted a person, so this stays off the public gallery.';
    return choice.shareFriends ? `${line} Friends see it two days after you play.` : line;
  }
  const friends = choice.shareFriends ? 'Friends see it two days after you play.' : 'Only you can see it.';
  return choice.gallery ? `${friends} A person looks at it before it goes in the court’s gallery.` : friends;
}

/** Where one of the player's own photos stands, in one or two short sentences. */
export function photoStatus(p: MyPhoto): string {
  if (p.state === 'removed') return 'We took this photo down. To ask why, email hello@playpaume.com.';
  if (p.state === 'held') return 'Only you can see this until we’ve had a look.';
  if (p.state !== 'ready') return 'Being checked. Only you can see it for now.';
  const friends = p.shareFriends ? 'Friends see it two days after you play.' : 'Only you can see it.';
  if (p.galleryState === 'queued') return `${friends} Waiting for a look before the court’s gallery.`;
  if (p.galleryState === 'approved')
    return `${friends} Approved for the court’s gallery, without your name. New photos join it once a month.`;
  if (p.galleryState === 'rejected') return `${friends} It was not picked for the court’s gallery.`;
  return friends;
}

/** The short label under a thumbnail, only when there is something to say. */
export function photoBadge(p: MyPhoto): string | null {
  if (p.state === 'removed') return 'Taken down';
  if (p.state === 'held') return 'Only you, for now';
  if (p.state !== 'ready') return 'Being checked';
  return null;
}

/** What a screen reader says for a photo: what it is, never a guess at what is in it. */
export function photoLabel(kind: PhotoKind, court: string, who?: string): string {
  if (kind === 'me') return who ? `Photo of ${who} at ${court}` : `Your photo of you at ${court}`;
  return who ? `Photo of ${court} by ${who}` : `Your photo of ${court}`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "A player, December 2026" from the first of a month. Never a day and never a name. */
export function galleryCaption(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return MONTHS[m - 1] ? `A player, ${MONTHS[m - 1]} ${y}` : 'A player';
}

const ERRORS: Record<string, string> = {
  photos_off: 'Photos are off right now. Your check-in is safe.',
  not_eligible: 'Photos are for people 18 and over who agreed to the community terms.',
  window_closed: 'It is too late to add this one. Photos go on within 48 hours, and camera photos sooner.',
  venue_forbids: VENUE_FORBIDS,
  already_has_photo: 'This check-in already has a photo of this kind. Delete it first to change it.',
  rate_limited: 'That is a lot of photos for now. Try again in an hour.',
  no_checkin: 'This check-in is no longer on your record.',
  no_photo: 'That photo is gone. Choose it again.',
  file_missing: 'The photo did not finish uploading. Try again.',
  bad_photo: 'We could not read that photo. Try another one.',
  not_gallery_eligible: 'This photo can’t go in the court’s gallery.',
  sign_in: 'Sign in first.',
};
export const PHOTO_OFFLINE = 'That did not go through. Check your connection and try again.';

/** Codes a second try can fix with the same photo; for the rest the player picks again or stops. */
export const RETRYABLE = new Set(['offline', 'try_again', 'file_missing', 'rate_limited']);

export function photoErrorCopy(code: string): string {
  return ERRORS[code] ?? PHOTO_OFFLINE;
}

/**
 * Reasons for reporting a photo. Child safety first, then the one people in photos need most.
 * The first three hide a friend's photo at once (report_content).
 */
export const PHOTO_REPORT_REASONS = [
  { value: 'child_safety', label: 'Involves someone under 18' },
  { value: 'privacy', label: 'I’m in this photo, or it exposes someone' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'stalking', label: 'Following me or sharing where I am' },
  { value: 'harassment', label: 'Threats, harassment or bullying' },
  { value: 'hate', label: 'Hate or abuse' },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'other', label: 'Something else' },
] as const;
export type PhotoReportReason = (typeof PHOTO_REPORT_REASONS)[number]['value'];
