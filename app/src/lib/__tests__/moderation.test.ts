import { actionsFor, sortInbox, targetLabel, type ModReport } from '@/lib/moderation/api';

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
  expect(actionsFor(r({}))).toEqual(['dismiss', 'remove_content', 'suspend']);
  expect(actionsFor(r({ target_kind: 'user' }))).toEqual(['dismiss', 'suspend']);
  // A court's ratings go to the rating hold review; there is nothing to take down or suspend here.
  expect(actionsFor(r({ target_kind: 'ratings', target_user: null }))).toEqual(['dismiss']);
  expect(actionsFor(r({ status: 'actioned', removed: true, target_suspended: true }))).toEqual(['unsuspend']);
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
  expect(actionsFor(r({ target_kind: 'tip' }))).toEqual(['dismiss', 'remove_content', 'suspend']);
});
