import { createClient } from '@supabase/supabase-js';

import { type AlertPhoto, type AlertReport, handleAlert } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) =>
  handleAlert(req, {
    async isSignedIn(r) {
      const jwt = r.headers.get('authorization')?.replace(/^Bearer /i, '');
      if (!jwt) return false;
      const { data } = await admin.auth.getUser(jwt);
      return Boolean(data.user);
    },
    async cronSecretOk(secret) {
      const { data, error } = await admin.rpc('cron_secret_ok', { p_secret: secret });
      if (error) throw new Error(`cron_secret_ok: ${error.message}`);
      return data === true;
    },
    async claim() {
      const { data, error } = await admin.rpc('claim_report_alerts', { p_limit: 50 });
      if (error) throw new Error(error.message);
      return (data ?? []) as AlertReport[];
    },
    async release(ids) {
      const { error } = await admin.rpc('release_report_alerts', { p_ids: ids });
      if (error) throw new Error(error.message);
    },
    async claimPhotos() {
      const { data, error } = await admin.rpc('claim_photo_alerts');
      if (error) throw new Error(`claim_photo_alerts: ${error.message}`);
      return (data ?? []) as AlertPhoto[];
    },
    async releasePhotos(ids) {
      const { error } = await admin.rpc('release_photo_alerts', { p_ids: ids });
      if (error) throw new Error(`release_photo_alerts: ${error.message}`);
    },
    async send({ subject, text }) {
      const key = Deno.env.get('RESEND_API_KEY');
      const to = (Deno.env.get('MODERATION_EMAILS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const from = Deno.env.get('ALERT_FROM') ?? 'Paume Moderation <alerts@playpaume.com>';
      if (!key || to.length === 0) throw new Error('RESEND_API_KEY or MODERATION_EMAILS not set');
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to, subject, text }),
      });
      if (!res.ok) throw new Error(`resend ${res.status}`);
    },
  })
);
