// Registers a device's App Attest key (docs/specs/checkin.md, task C6). Wiring only; the flow is in handler.ts.
import { createClient } from '@supabase/supabase-js';

import { verifyAttestation } from '../_shared/app-attest.ts';
import { attestConfig } from '../_shared/attest-config.ts';
import { handleRegister } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const config = attestConfig((k) => Deno.env.get(k));

Deno.serve((req) =>
  handleRegister(req, {
    config,
    async userFromRequest(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return null;
      const { data } = await admin.auth.getUser(jwt);
      return data.user ? { id: data.user.id } : null;
    },
    async sessionNonce(sessionId, userId) {
      const { data, error } = await admin.rpc('session_nonce', { p_session_id: sessionId, p_user_id: userId });
      if (error) throw new Error(`session_nonce: ${error.message}`);
      return data;
    },
    async consumeSession(sessionId, userId) {
      const { data, error } = await admin.rpc('consume_checkin_session', {
        p_session_id: sessionId,
        p_user_id: userId,
      });
      if (error) throw new Error(`consume_checkin_session: ${error.message}`);
      return data?.[0]?.state ?? 'missing';
    },
    verify: verifyAttestation,
    async saveKey(row) {
      const { error } = await admin.from('device_attest_keys').upsert(row, {
        onConflict: 'key_id',
        ignoreDuplicates: true,
      });
      if (error) throw new Error(`device_attest_keys: ${error.message}`);
      const { data, error: readError } = await admin
        .from('device_attest_keys')
        .select('user_id')
        .eq('key_id', row.key_id)
        .single();
      if (readError) throw new Error(`device_attest_keys: ${readError.message}`);
      return data;
    },
  })
);
