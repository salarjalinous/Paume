/**
 * Loads seed output into Supabase with the service role key.
 * Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node src/load.ts out/courts.ndjson
 * The service role bypasses RLS: run only in CI, never ship this key.
 *
 * New courts are inserted whole. Existing courts get source fields only (refreshPatch), so a
 * re-seed never undoes a person's review of access, status, season or review_status; rows
 * still awaiting review also take the seed's review decision (hidden OSM sites, approved
 * curated venues).
 *
 * Then venues: link_venues (supabase/migrations/20261224100000_venues.sql) joins rows that
 * are the same place (a Parks site and its bubble) into one venue. It only fills rows with
 * no venue yet, so a person's link is kept.
 *
 * Then prices: every seeded court that carries a price list (NYC Parks permits, curated
 * venues) has its court_prices replaced by the seed's list. The seed is their only writer.
 */
import { readFile } from 'node:fs/promises';

import { createClient } from '@supabase/supabase-js';

import { pricePlan } from './prices.ts';
import { courtRow, refreshPatch } from './rows.ts';
import type { ReviewStatus, SeedCourt } from './types.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
const files = process.argv.slice(2);
if (files.length === 0) throw new Error('pass at least one .ndjson file');

const db = createClient(url, key, { auth: { persistSession: false } });

const courts: SeedCourt[] = [];
for (const f of files) {
  const text = await readFile(f, 'utf8');
  for (const line of text.split('\n')) if (line.trim()) courts.push(JSON.parse(line) as SeedCourt);
}

const existing = new Map<string, ReviewStatus>();
const ids = new Map<string, string>();
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from('courts').select('id, source_name, source_id, review_status').order('id').range(from, from + 999);
  if (error) throw error;
  for (const r of data) {
    existing.set(`${r.source_name}/${r.source_id}`, r.review_status as ReviewStatus);
    ids.set(`${r.source_name}/${r.source_id}`, r.id as string);
  }
  if (data.length < 1000) break;
}

const rows = courts.map(courtRow);
const fresh = rows.filter((r) => !existing.has(`${r.source_name}/${r.source_id}`));
const known = rows.filter((r) => existing.has(`${r.source_name}/${r.source_id}`));

const BATCH = 500;
for (let i = 0; i < fresh.length; i += BATCH) {
  const { data, error } = await db.from('courts').insert(fresh.slice(i, i + BATCH)).select('id, source_name, source_id');
  if (error) throw error;
  for (const r of data) ids.set(`${r.source_name}/${r.source_id}`, r.id as string);
}
console.log(`inserted ${fresh.length} new courts`);

let decided = 0;
for (const r of known) {
  const patch = refreshPatch(r, existing.get(`${r.source_name}/${r.source_id}`)!);
  if ('review_status' in patch) decided++;
  const { error } = await db.from('courts').update(patch).eq('source_name', r.source_name).eq('source_id', r.source_id);
  if (error) throw error;
}
console.log(`refreshed source fields on ${known.length} existing courts (${decided} unreviewed rows took the seed's review decision)`);

const plan = pricePlan(courts, ids);
if (plan.missing.length) throw new Error(`no court id for ${plan.missing.length} seeded courts with prices: ${plan.missing.slice(0, 5).join(', ')}`);
// Delete in chunks small enough for a URL, then insert the new lists.
for (let i = 0; i < plan.replace.length; i += 100) {
  const { error } = await db.from('court_prices').delete().in('court_id', plan.replace.slice(i, i + 100));
  if (error) throw error;
}
for (let i = 0; i < plan.rows.length; i += BATCH) {
  const { error } = await db.from('court_prices').insert(plan.rows.slice(i, i + BATCH));
  if (error) throw error;
}
console.log(`replaced prices on ${plan.replace.length} courts (${plan.rows.length} prices)`);

const { data: linked, error: linkError } = await db.rpc('link_venues');
if (linkError) throw linkError;
console.log(`venues: ${JSON.stringify(linked)}`);
