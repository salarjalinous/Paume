import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';

import { approveAndFollowBack, acceptInvite, inviteShareMessage, previewInvite } from '@/lib/share/invites';
import { shareStampImage, stampFromParams, stampShareParams, stampShareProps } from '@/lib/share/stamp';
import { requestFollow, respondFollow, rpc } from '@/lib/social/api';

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn(async () => 'file:///cache/stamp.png') }));
jest.mock('@/lib/social/api', () => ({
  rpc: jest.fn(),
  respondFollow: jest.fn(async () => {}),
  requestFollow: jest.fn(async () => 'accepted'),
}));

const checkin = {
  id: 'k1',
  courtId: 'c1',
  courtName: 'Central Park Tennis Center',
  surfaces: ['clay'],
  borough: 'Manhattan',
  playedOn: '2027-01-14',
  checkedInAt: new Date('2027-01-14T15:32:00Z'),
  status: 'verified',
  hidden: false,
};

describe('stamp share card', () => {
  it('carries the username, the day and the court name, and nothing else', () => {
    const s = stampShareProps({ username: 'ana', ...checkin });
    expect(s).toEqual({ username: 'ana', isoDate: '2027-01-14', court: 'Central Park Tennis Center' });
    expect(Object.keys(s!).sort()).toEqual(['court', 'isoDate', 'username']);
    // No time of day, coordinates or ids, even in the route params.
    expect(stampShareParams(s!)).toEqual({ date: '2027-01-14', court: 'Central Park Tennis Center' });
    expect(JSON.stringify(stampShareParams(s!))).not.toMatch(/15:32|c1|k1|lat|lng|lon/);
  });

  it('is offered only for a verified check-in with a real day and court', () => {
    expect(stampShareProps({ username: 'ana', ...checkin, status: 'pending' })).toBeNull();
    expect(stampShareProps({ username: 'ana', ...checkin, status: 'rejected' })).toBeNull();
    expect(stampShareProps({ username: 'ana', ...checkin, playedOn: 'yesterday' })).toBeNull();
    expect(stampShareProps({ username: 'ana', ...checkin, courtName: '  ' })).toBeNull();
  });

  it('reads the share screen params back, rejecting anything else', () => {
    expect(stampFromParams('ana', { date: '2027-01-14', court: 'McCarren Park' })).toEqual({
      username: 'ana',
      isoDate: '2027-01-14',
      court: 'McCarren Park',
    });
    expect(stampFromParams('ana', { date: ['2027-01-14'], court: 'x' })).toBeNull();
    expect(stampFromParams('ana', {})).toBeNull();
  });

  it('captures a PNG only when asked, then opens the share sheet', async () => {
    const ref = { current: {} as never };
    expect(captureRef).not.toHaveBeenCalled();
    await expect(shareStampImage(ref)).resolves.toBe('shared');
    expect(captureRef).toHaveBeenCalledWith(ref, { format: 'png', quality: 1, result: 'tmpfile' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/stamp.png', expect.objectContaining({ mimeType: 'image/png' }));
  });

  it('says so when the phone cannot share, without capturing', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValueOnce(false);
    (captureRef as jest.Mock).mockClear();
    await expect(shareStampImage({ current: null })).resolves.toBe('unavailable');
    expect(captureRef).not.toHaveBeenCalled();
  });
});

describe('invite client', () => {
  beforeEach(() => jest.clearAllMocks());

  it('never calls the server with a malformed code', async () => {
    await expect(previewInvite('../x')).resolves.toBeNull();
    await expect(acceptInvite('short')).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('previews and accepts with the canonical code', async () => {
    (rpc as jest.Mock).mockResolvedValueOnce([{ username: 'ann', relation: 'none' }]);
    await expect(previewInvite('K7M2P9QRST4V')).resolves.toEqual({ username: 'ann', relation: 'none' });
    expect(rpc).toHaveBeenCalledWith('invite_preview', { p_code: 'k7m2p9qrst4v' });
    (rpc as jest.Mock).mockResolvedValueOnce([]);
    await expect(acceptInvite('k7m2p9qrst4v')).resolves.toBeNull();
    expect(rpc).toHaveBeenLastCalledWith('redeem_invite', { p_code: 'k7m2p9qrst4v' });
  });

  it('approves, then follows back, in that order', async () => {
    const order: string[] = [];
    (respondFollow as jest.Mock).mockImplementationOnce(async () => void order.push('approve'));
    (requestFollow as jest.Mock).mockImplementationOnce(async () => void order.push('follow'));
    await approveAndFollowBack('ben');
    expect(respondFollow).toHaveBeenCalledWith('ben', true);
    expect(requestFollow).toHaveBeenCalledWith('ben');
    expect(order).toEqual(['approve', 'follow']);
  });

  it('shares a message that says what Paume is and nothing about where you play', () => {
    const msg = inviteShareMessage('ann', 'https://playpaume.com/u/k7m2p9qrst4v');
    expect(msg).toBe('Add ann on Paume, the record of every tennis court you play: https://playpaume.com/u/k7m2p9qrst4v');
    expect(inviteShareMessage(null, 'https://playpaume.com/u/k7m2p9qrst4v')).toMatch(/^Add me on Paume/);
  });
});
