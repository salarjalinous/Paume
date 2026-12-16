// Supabase Edge Function entry point. Wiring only; the flow is in handler.ts.
import { createClient } from '@supabase/supabase-js';

import { attestConfig } from '../_shared/attest-config.ts';
import { makeVerifyAttest } from './attest.ts';
import { handleVerify, reviewAccountIds } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// Comma-separated auth user ids allowed to reach "verified" without a valid App Attest assertion
// (field testers on simulators or Android builds).
const trustedTesters = new Set(
  (Deno.env.get('TRUSTED_TESTER_IDS') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
);
// App Review accounts (docs/specs/checkin.md section 4.3): comma-separated auth user ids, at most
// five. Only the accounts named in the App Store review notes; never a player.
const reviewAccounts = reviewAccountIds(Deno.env.get('REVIEW_ACCOUNT_IDS'), (msg) => console.error(msg));
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

const verifyAttest = makeVerifyAttest(attestConfig((k) => Deno.env.get(k)), {
  async find(keyId, userId) {
    const { data, error } = await admin
      .from('device_attest_keys')
      .select('public_key, counter')
      .eq('key_id', keyId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(`device_attest_keys: ${error.message}`);
    return data;
  },
  async advance(keyId, userId, counter) {
    const { data, error } = await admin
      .from('device_attest_keys')
      .update({ counter })
      .eq('key_id', keyId)
      .eq('user_id', userId)
      .lt('counter', counter)
      .select('key_id');
    if (error) throw new Error(`device_attest_keys: ${error.message}`);
    return (data ?? []).length === 1;
  },
}, (msg) => console.warn(msg));

Deno.serve((req) =>
  handleVerify(req, {
    now: () => new Date(),
    async userFromRequest(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return null;
      const { data } = await admin.auth.getUser(jwt);
      return data.user ? { id: data.user.id } : null;
    },
    async rpc(fn, args) {
      const { data, error } = await admin.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    },
    isTrustedTester: (id) => trustedTesters.has(id),
    isReviewAccount: (id) => reviewAccounts.has(id.toLowerCase()),
    verifyAttest,
  })
);
