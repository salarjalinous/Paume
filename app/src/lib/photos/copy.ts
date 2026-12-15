/**
 * Words for the camera primer, shown before the first camera permission prompt
 * (docs/specs/photos.md sections 6 and 9). A photo is always optional: a check-in
 * counts without one, and the library picker works with the camera off.
 */
export const CAMERA_PRIMER = {
  title: 'Add a photo',
  body: 'Take a photo of the court, or of you at the court. It is optional: your check-in counts without one.',
  next: 'Paume asks to use the camera next. If you say no, you can still choose a photo from your library.',
  continue: 'Continue',
  notNow: 'Not now',
} as const;

/** Shown instead when the camera was turned off and the system will not ask again. */
export const CAMERA_BLOCKED = {
  title: 'The camera is off',
  body: 'You can still choose a photo from your library. To take one with Paume, turn on the camera in Settings.',
  openSettings: 'Open Settings',
  notNow: 'Not now',
} as const;
