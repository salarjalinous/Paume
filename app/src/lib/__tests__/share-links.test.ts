import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { qrRuns } from '@/components/share/qr-code';
import { safeScreenName, screenName } from '@/lib/analytics/screen-name';
import { launchPath } from '@/lib/home/launch';
import {
  courtUrl,
  inviteUrl,
  normalizeCourtId,
  normalizeInviteCode,
  parseShareLink,
  SITE_ORIGIN,
} from '@/lib/share/links';

const CODE = 'k7m2p9qrst4v';
const COURT = '3f0b6a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

describe('invite codes', () => {
  it('accepts the 12-character alphabet, any case, and trims', () => {
    expect(normalizeInviteCode(CODE)).toBe(CODE);
    expect(normalizeInviteCode(` ${CODE.toUpperCase()} `)).toBe(CODE);
  });
  it('rejects look-alike characters, wrong lengths and non-strings', () => {
    expect(normalizeInviteCode('k7m2p9qrst4o')).toBeNull(); // o
    expect(normalizeInviteCode('k7m2p9qrst41')).toBeNull(); // 1
    expect(normalizeInviteCode('k7m2p9qrst4')).toBeNull();
    expect(normalizeInviteCode('k7m2p9qrst4vv')).toBeNull();
    expect(normalizeInviteCode(undefined)).toBeNull();
    expect(normalizeInviteCode('../../etc')).toBeNull();
  });
});

describe('share links', () => {
  it('builds links on playpaume.com', () => {
    expect(SITE_ORIGIN).toBe('https://playpaume.com');
    expect(inviteUrl(CODE)).toBe(`https://playpaume.com/u/${CODE}`);
    expect(courtUrl(COURT)).toBe(`https://playpaume.com/c/${COURT}`);
  });

  it('reads universal links, the app scheme and bare paths', () => {
    expect(parseShareLink(`https://playpaume.com/u/${CODE}`)).toEqual({ kind: 'invite', code: CODE });
    expect(parseShareLink(`https://www.playpaume.com/u/${CODE}/?utm=x#y`)).toEqual({ kind: 'invite', code: CODE });
    expect(parseShareLink(`paume://u/${CODE}`)).toEqual({ kind: 'invite', code: CODE });
    expect(parseShareLink(`/u/${CODE.toUpperCase()}`)).toEqual({ kind: 'invite', code: CODE });
    expect(parseShareLink(`https://playpaume.com/c/${COURT.toUpperCase()}`)).toEqual({ kind: 'court', courtId: COURT });
    expect(parseShareLink(`paume://c/${COURT}`)).toEqual({ kind: 'court', courtId: COURT });
  });

  it('ignores other sites, other paths and malformed values', () => {
    expect(parseShareLink(`https://evil.example/u/${CODE}`)).toBeNull();
    expect(parseShareLink(`https://playpaume.com.evil.example/u/${CODE}`)).toBeNull();
    expect(parseShareLink(`javascript://u/${CODE}`)).toBeNull();
    expect(parseShareLink('https://playpaume.com/privacy/')).toBeNull();
    expect(parseShareLink(`https://playpaume.com/u/${CODE}/extra`)).toBeNull();
    expect(parseShareLink('https://playpaume.com/c/not-a-uuid')).toBeNull();
    expect(parseShareLink('https://playpaume.com/u/%E0%A4%A')).toBeNull();
    expect(parseShareLink('u/abc')).toBeNull();
    expect(normalizeCourtId('nope')).toBeNull();
  });

  it('opens a share link where it points, not on Home', () => {
    expect(launchPath(`/u/${CODE}`, true)).toBe(`/u/${CODE}`);
    expect(launchPath(`/c/${COURT}`, true)).toBe(`/c/${COURT}`);
  });
});

describe('universal links config', () => {
  const appDir = join(__dirname, '..', '..', '..');
  const ios = JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')).expo.ios;
  const aasa = JSON.parse(readFileSync(join(appDir, '..', 'site', '.well-known', 'apple-app-site-association'), 'utf8'));

  it('the app claims playpaume.com, and the site names this exact app', () => {
    expect(ios.associatedDomains).toEqual(['applinks:playpaume.com']);
    const appId = `${ios.appleTeamId}.${ios.bundleIdentifier}`;
    expect(appId).toBe('ZKUZMVC2NY.app.paume.mobile');
    const detail = aasa.applinks.details[0];
    expect(detail.appIDs).toEqual([appId]);
    expect(detail.components.map((c: { '/': string }) => c['/'])).toEqual(['/u/*', '/c/*', '/h/*']);
  });

  it('claims only the share paths, never the policy pages', () => {
    const paths = aasa.applinks.details.flatMap((d: { components: { '/': string }[] }) => d.components.map((c) => c['/']));
    for (const p of paths) expect(p).toMatch(/^\/[uch]\/\*$/);
  });
});

describe('QR code', () => {
  it('encodes an invite link as a square matrix with the three finder patterns', () => {
    const { size, runs } = qrRuns(inviteUrl(CODE));
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    // Each finder pattern's top edge is a run of seven dark modules: top-left and top-right.
    expect(runs).toContainEqual({ x: 0, y: 0, length: 7 });
    expect(runs).toContainEqual({ x: size - 7, y: 0, length: 7 });
    expect(runs).toContainEqual({ x: 0, y: size - 7, length: 7 });
    for (const r of runs) expect(r.x + r.length).toBeLessThanOrEqual(size);
  });
});

describe('analytics never see a share code', () => {
  it('names share screens by route pattern', () => {
    expect(screenName(['u', '[code]'])).toBe('u/[code]');
    expect(screenName(['c', '[id]'])).toBe('c/[id]');
  });
  it('drops the code from a path, even an all-letter one', () => {
    expect(safeScreenName('/u/abcdefghjkmn')).toBe('u/[param]');
    expect(safeScreenName(`/u/${CODE}?x=1`)).toBe('u/[param]');
    expect(safeScreenName(`/c/${COURT}`)).toBe('c/[param]');
    expect(safeScreenName('u/[code]')).toBe('u/[code]');
    expect(safeScreenName('/court/[id]')).toBe('court/[id]');
  });
});
