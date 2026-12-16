import { HIDE_SOCIAL_FLAG, isSocialTabVisible, readSocialTabVisible } from '@/lib/flags/social';
import { setAnalyticsClientForTests } from '@/lib/analytics';
import { activityDay, activityLine, isVisibleActivity, visibleActivity, type ActivityItem } from '@/lib/social/activity';
import { rowToActivity } from '@/lib/social/api';

const NOW = new Date(2026, 11, 13, 18, 0);
const item = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'x',
  kind: 'checkin',
  username: 'mara.k',
  happenedAt: new Date(NOW.getTime() - 2 * 86_400_000),
  courtId: 'c1',
  courtName: 'McCarren Park tennis courts',
  borough: 'Brooklyn',
  surfaces: ['hard'],
  viewerFollows: true,
  blocked: false,
  ...over,
});

describe('activity rules', () => {
  it('shows an accepted follow’s check-in after 24 hours', () => {
    expect(isVisibleActivity(item(), NOW)).toBe(true);
  });
  it('hides anything younger than 24 hours', () => {
    expect(isVisibleActivity(item({ happenedAt: new Date(NOW.getTime() - 23 * 3_600_000) }), NOW)).toBe(false);
  });
  it('hides people the viewer does not follow, and blocked people', () => {
    expect(isVisibleActivity(item({ viewerFollows: false }), NOW)).toBe(false);
    expect(isVisibleActivity(item({ blocked: true }), NOW)).toBe(false);
  });
  it('never shows a check-in without a public court', () => {
    expect(isVisibleActivity(item({ courtId: null }), NOW)).toBe(false);
    expect(isVisibleActivity(item({ courtName: null }), NOW)).toBe(false);
  });
  it('maps server rows to the day only, never a time', () => {
    const a = rowToActivity({
      checkin_id: 'k1',
      username: 'ben',
      played_on: '2026-12-10',
      court_id: 'c1',
      court_name: 'McCarren Park tennis courts',
      borough: 'Brooklyn',
      surfaces: null,
    });
    expect(a.happenedAt).toEqual(new Date(2026, 11, 10));
    expect(a.surfaces).toEqual([]);
    expect(visibleActivity([a], NOW)).toHaveLength(1);
  });
  it('says the day, never a time', () => {
    expect(activityDay(new Date(2026, 11, 12, 9, 41), NOW)).toBe('Yesterday');
    expect(activityDay(new Date(2026, 11, 10, 9, 41), NOW)).toBe('Thursday');
    expect(activityDay(new Date(2026, 11, 1, 9, 41), NOW)).toBe('1 December');
    expect(activityLine(item())).toBe('lusi hic at McCarren Park tennis courts');
    expect(activityLine(item())).not.toMatch(/\d{1,2}:\d{2}/);
  });
});

describe('social tab kill switch', () => {
  afterEach(() => setAnalyticsClientForTests(undefined));
  it('is shown unless the hide flag is on', () => {
    expect(isSocialTabVisible(undefined)).toBe(true);
    expect(isSocialTabVisible(false)).toBe(true);
    expect(isSocialTabVisible(true)).toBe(false);
    expect(isSocialTabVisible('true')).toBe(false);
  });
  it('reads the PostHog flag', () => {
    const getFeatureFlag = jest.fn().mockReturnValue(true);
    setAnalyticsClientForTests({ getFeatureFlag } as never);
    expect(readSocialTabVisible()).toBe(false);
    expect(getFeatureFlag).toHaveBeenCalledWith(HIDE_SOCIAL_FLAG);
  });
  it('shows the tab when analytics is off', () => {
    setAnalyticsClientForTests(null);
    expect(readSocialTabVisible()).toBe(true);
  });
});

describe('invite link requests', () => {
  it('lists requests from your invite link apart, for one-tap follow back', () => {
    const { groupConnections } = jest.requireActual('@/lib/social/api');
    const g = groupConnections([
      { username: 'ben', kind: 'request', since: '', via: 'invite_link' },
      { username: 'cat', kind: 'request', since: '', via: null },
      { username: 'dee', kind: 'follower', since: '', via: 'invite_link' },
    ]);
    expect(g.requests).toEqual(['ben', 'cat']);
    expect(g.invited).toEqual(['ben']);
  });
});
