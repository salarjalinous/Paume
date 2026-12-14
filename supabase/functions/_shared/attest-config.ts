// App Attest settings shared by register-attest and verify-checkin.

/** iOS bundle identifier (app.json `ios.bundleIdentifier`). Part of the App ID Apple hashes into rpIdHash. */
export const BUNDLE_ID = 'app.paume.mobile';

export interface AttestConfig {
  /** Apple Developer Team ID. Null when unset or malformed: callers must fail closed. */
  teamId: string | null;
  bundleId: string;
  /** Accept development-environment keys. The app ships the production entitlement, so this stays off. */
  allowDevelopment: boolean;
}

export function attestConfig(env: (name: string) => string | undefined): AttestConfig {
  const team = env('APPLE_TEAM_ID')?.trim() ?? '';
  return {
    teamId: /^[A-Z0-9]{10}$/.test(team) ? team : null,
    bundleId: BUNDLE_ID,
    allowDevelopment: env('APP_ATTEST_ALLOW_DEV') === 'true',
  };
}
