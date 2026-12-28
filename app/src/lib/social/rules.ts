/**
 * What Paume promises about reports, said the same way everywhere a report is sent (counsel
 * review 2026-12-16: an aim, not a guarantee, safety first, and 911 for danger).
 */
export const REPORT_PROMISE =
  'We aim to review reports within 24 hours, safety reports first. If you are in danger, call 911.';

/** Apple guideline 1.2 asks the terms to say this in so many words. */
export const ZERO_TOLERANCE = 'There is no tolerance for objectionable content or abusive users.';

/** The line shown after a report is sent. */
export const REPORT_THANKS = `Thanks for the report. ${REPORT_PROMISE}`;

/** The community terms in short, shown on the one gate before Friends (app/friends/gate.tsx). */
export const COMMUNITY_RULES = [
  'Be kind. No harassment, hate, threats or sexual content.',
  'Never use Paume to follow, track or find someone who has not asked you to.',
  'Add only photos you took, of the court or of you there, with people who are happy to be in them.',
  'Respect courts: no checking in at private or closed courts, follow posted rules and permits.',
  `Report anything that breaks these rules. ${REPORT_PROMISE} Accounts that break them are removed.`,
  ZERO_TOLERANCE,
];
