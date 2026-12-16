import { reportUser } from '@/lib/social/api';

const mockRpc = jest.fn(async () => ({ data: null, error: null }));
const mockInvoke = jest.fn(async () => ({ error: null }));
jest.mock('@/lib/supabase', () => ({
  getSupabase: () => ({ rpc: mockRpc, functions: { invoke: mockInvoke } }),
}));

beforeEach(() => jest.clearAllMocks());

describe('reportUser', () => {
  it('sends no details unless the screen has context for moderators', async () => {
    await reportUser('omar', 'harassment');
    expect(mockRpc).toHaveBeenCalledWith('report_user', { p_username: 'omar', p_reason: 'harassment' });
    expect(mockInvoke).toHaveBeenCalledWith('report-alert', { method: 'POST' });
  });

  it('passes details (a hit note) and keeps them within the 500 characters the table allows', async () => {
    await reportUser('omar', 'other', "From a hit link. The hit's note: Bring balls");
    expect(mockRpc).toHaveBeenCalledWith('report_user', {
      p_username: 'omar',
      p_reason: 'other',
      p_details: "From a hit link. The hit's note: Bring balls",
    });
    await reportUser('omar', 'other', 'x'.repeat(600));
    expect((mockRpc.mock.calls[1] as unknown[])[1]).toMatchObject({ p_details: 'x'.repeat(500) });
  });
});
