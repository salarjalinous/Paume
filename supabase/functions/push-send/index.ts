// Delivers queued push notifications through Expo (see handler.ts).
// Deployed with --no-verify-jwt: pg_cron calls it through pg_net with the x-cron-secret
// header, which is checked against the Vault secret the migration created, never an API key.
// Optional function secret EXPO_ACCESS_TOKEN, when Expo's enhanced push security is on.
import { createClient } from '@supabase/supabase-js';

import { type Claimed, handlePushSend } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) =>
  handlePushSend(req, {
    async checkSecret(secret) {
      const { data, error } = await admin.rpc('push_secret_ok', { p_secret: secret });
      if (error) throw new Error(`push_secret_ok: ${error.message}`);
      return data as boolean | null;
    },
    async claim(limit) {
      const { data, error } = await admin.rpc('push_claim', { p_limit: limit });
      if (error) throw new Error(`push_claim: ${error.message}`);
      return (data ?? []) as Claimed[];
    },
    async record(o) {
      const { error } = await admin.rpc('push_record', {
        p_sent: o.sent,
        p_retry: o.retry,
        p_failed: o.failed,
        p_tickets: o.tickets,
        p_dead: o.dead,
        p_error: o.error,
      });
      if (error) throw new Error(`push_record: ${error.message}`);
    },
    async receiptsDue(limit) {
      const { data, error } = await admin.rpc('push_receipts_due', { p_limit: limit });
      if (error) throw new Error(`push_receipts_due: ${error.message}`);
      return (data ?? []) as { ticket_id: string; token: string }[];
    },
    async receiptsDone(ids, dead) {
      const { error } = await admin.rpc('push_receipts_done', { p_ticket_ids: ids, p_dead: dead });
      if (error) throw new Error(`push_receipts_done: ${error.message}`);
    },
    async defer(ids) {
      const { error } = await admin.rpc('push_defer', { p_ids: ids });
      if (error) throw new Error(`push_defer: ${error.message}`);
    },
    fetch: (input, init) => fetch(input, init),
    accessToken: Deno.env.get('EXPO_ACCESS_TOKEN') ?? null,
  })
);
