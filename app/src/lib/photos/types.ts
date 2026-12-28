export type PhotoKind = 'court' | 'me';
export type PhotoSource = 'camera' | 'library';
export type PhotoState = 'uploading' | 'screening' | 'ready' | 'held' | 'removed';
/** What photo-process says about a finished photo. */
export type PhotoNote = 'ok' | 'face_found' | 'held_for_review';

/** A photo and the short-lived links to its files. A link is null when the file could not be signed. */
export type PhotoFile = { width: number | null; height: number | null; thumbUrl: string | null; fullPath: string | null };

/** One of the player's own photos, whatever its state. */
export type MyPhoto = PhotoFile & {
  id: string;
  checkinId: string;
  kind: PhotoKind;
  source: PhotoSource;
  state: PhotoState;
  shareFriends: boolean;
  galleryOptIn: boolean;
  galleryState: 'none' | 'queued' | 'approved' | 'rejected';
};

/** A friend's photo, released with its check-in. */
export type FriendPhoto = PhotoFile & { id: string; checkinId: string; kind: PhotoKind };

/** An anonymous photo on a court page. `month` is the first of the month, never the day. */
export type GalleryPhoto = PhotoFile & { id: string; month: string };

/** What can still be added to a check-in, decided by the server (photo_options). */
export type PhotoOptions = {
  checkinId: string;
  venueForbids: boolean;
  camera: readonly PhotoKind[];
  library: readonly PhotoKind[];
  /** Whether a camera photo of the court may be offered to the gallery. */
  gallery: boolean;
};
