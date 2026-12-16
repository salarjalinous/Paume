import { actionLabel, actionsFor, confirmBody, reporterLabel, sortInbox, targetLabel, type ModReport } from '@/lib/moderation/api';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const r = (over: Partial<ModReport>): ModReport => ({
  id: 'x',
  created_at: '2026-12-14T10:00:00Z',
  status: 'open',
  target_kind: 'checkin',
  target_id: 't',
  reason: 'spam',
  details: null,
  reporter: 'amy',
  target_user: 'bob',
  target_suspended: false,
  preview: null,
  removed: false,
  open_reports_on_target: 1,
  ...over,
});

it('puts stalking, then other harm, ahead of spam, oldest first within each', () => {
  const rows = [
    r({ id: 'spam-old', created_at: '2026-12-14T01:00:00Z' }),
    r({ id: 'hate', reason: 'hate' }),
    r({ id: 'stalk', reason: 'stalking', created_at: '2026-12-14T11:00:00Z' }),
    r({ id: 'harass-old', reason: 'harassment', created_at: '2026-12-14T02:00:00Z' }),
  ];
  expect(sortInbox(rows).map((x) => x.id)).toEqual(['stalk', 'harass-old', 'hate', 'spam-old']);
});

it('offers only actions that fit the report', () => {
  expect(actionsFor(r({}))).toEqual(['dismiss', 'remove_content', 'suspend', 'mark_under_18', 'hold_account']);
  expect(actionsFor(r({ target_kind: 'user' }))).toEqual(['dismiss', 'suspend', 'mark_under_18', 'hold_account']);
  // Someone already under 18 is not marked again.
  expect(actionsFor(r({ target_kind: 'user', target_minor: true }))).toEqual(['dismiss', 'suspend', 'hold_account']);
  // A court's ratings go to the rating hold review; there is nothing to take down or suspend here.
  expect(actionsFor(r({ target_kind: 'ratings', target_user: null }))).toEqual(['dismiss']);
  expect(actionsFor(r({ status: 'actioned', removed: true, target_suspended: true }))).toEqual([
    'unsuspend',
    'mark_under_18',
    'hold_account',
  ]);
  expect(actionsFor(r({ status: 'actioned', target_user: null, removed: true }))).toEqual([]);
});

it('labels the target without exposing anything beyond username and court', () => {
  expect(targetLabel(r({ preview: 'McCarren Park tennis courts' }))).toBe('Check-in by bob at McCarren Park tennis courts');
  expect(targetLabel(r({ target_kind: 'user', target_user: null }))).toBe('Account a deleted account');
  expect(targetLabel(r({ target_kind: 'ratings', details: 'Ratings at Sutton East' }))).toBe('Ratings at Sutton East');
  expect(targetLabel(r({ target_kind: 'ratings', details: 'free text' }))).toBe("A court's ratings");
});

it('labels a tip report with its words and court, and photo and brief reports plainly', () => {
  expect(targetLabel(r({ target_kind: 'tip', preview: '"Net on 3 sags" at CR Parks' }))).toBe(
    'Tip by bob: "Net on 3 sags" at CR Parks',
  );
  expect(targetLabel(r({ target_kind: 'photo', preview: 'CR Parks' }))).toBe('Photo by bob at CR Parks');
  expect(targetLabel(r({ target_kind: 'brief', target_user: null }))).toBe('A court brief');
  expect(targetLabel(r({ target_kind: 'brief', target_user: null, preview: 'LS Park: Players say' }))).toBe(
    'A court brief. LS Park: Players say',
  );
  expect(actionsFor(r({ target_kind: 'tip' }))).toEqual(['dismiss', 'remove_content', 'suspend', 'mark_under_18', 'hold_account']);
});

it('puts child safety first, then stalking, then other harm, then the rest', () => {
  const rows = [
    r({ id: 'stalk', reason: 'stalking', created_at: '2026-12-14T01:00:00Z' }),
    r({ id: 'spam', reason: 'spam', created_at: '2026-12-14T00:00:00Z' }),
    r({ id: 'privacy', reason: 'privacy' }),
    r({ id: 'child', reason: 'child_safety', created_at: '2026-12-14T12:00:00Z' }),
  ];
  expect(sortInbox(rows).map((x) => x.id)).toEqual(['child', 'stalk', 'privacy', 'spam']);
});

it('says the word filter only for filter reports, and a deleted account otherwise', () => {
  expect(reporterLabel({ reporter: null, source: 'word_filter' })).toBe('the word filter');
  expect(reporterLabel({ reporter: null, source: 'user' })).toBe('a deleted account');
  expect(reporterLabel({ reporter: 'amy', source: 'user' })).toBe('amy');
});

it('labels a hit report from the server record, and a running hold as one to extend', () => {
  const hit = r({ target_kind: 'hit', preview: 'Hit at LS Park, Dec 19 9:00 AM. Host bob. Note: Bring balls', details: 'ignore me' });
  expect(targetLabel(hit)).toBe('Hit, reporting bob. Hit at LS Park, Dec 19 9:00 AM. Host bob. Note: Bring balls');
  expect(actionLabel(r({}), 'hold_account')).toBe('Hold account');
  expect(actionLabel(r({ target_held_until: '2027-12-16T00:00:00Z' }), 'hold_account')).toBe('Extend the hold');
  expect(confirmBody(r({}), 'hold_account')).toMatch(/kept for a year/);
  expect(confirmBody(r({}), 'mark_under_18')).toMatch(/13 to 17/);
  expect(confirmBody(hit, 'remove_content')).toMatch(/cancelled/);
});
