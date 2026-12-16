/**
 * Writes the ODbL share-alike export (src/odbl/geojson.ts) to out/paume-odbl-courts.geojson.
 * Reads with the service role, like load.ts, so run it only in CI or on a trusted machine:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run export-odbl [-- out/file.geojson]
 * Publish the file where the app links its OSM credit from (see docs/decisions.md).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { createClient } from '@supabase/supabase-js';

import { type OdblCourtRow, odblGeoJson, type Pin, type Venue, ODBL } from './odbl/geojson.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
const outFile = process.argv[2] ?? 'out/paume-odbl-courts.geojson';
const db = createClient(url, key, { auth: { persistSession: false } });

const PAGE = 1000;
const rows: OdblCourtRow[] = [];
for (let from = 0; ; from += PAGE) {
  const { data, error } = await db.from('courts')
    .select('id, name, source_name, source_id, source_url, source_license, access, status, review_status, opted_out, surfaces, court_count, indoor, lit, borough, address, season_open_md, season_close_md, hours, venue_id')
    .eq('source_license', ODBL).order('id').range(from, from + PAGE - 1);
  if (error) throw error;
  rows.push(...((data ?? []) as OdblCourtRow[]));
  if (!data || data.length < PAGE) break;
}

const pins = new Map<string, Pin>();
for (let i = 0; i < rows.length; i += 200) {
  const { data, error } = await db.rpc('courts_by_id', { p_ids: rows.slice(i, i + 200).map((c) => c.id) });
  if (error) throw error;
  for (const r of (data ?? []) as Array<{ id: string; latitude: number; longitude: number }>) pins.set(r.id, r);
}

const venueIds = [...new Set(rows.map((r) => r.venue_id).filter((v): v is string => !!v))];
const venues = new Map<string, Venue>();
for (let i = 0; i < venueIds.length; i += 200) {
  const { data, error } = await db.from('venues').select('id, name').in('id', venueIds.slice(i, i + 200));
  if (error) throw error;
  for (const v of (data ?? []) as Venue[]) venues.set(v.id, v);
}

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const fc = odblGeoJson(rows, pins, venues, today);
await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, `${JSON.stringify(fc, null, 1)}\n`);
console.log(`wrote ${fc.features.length} ODbL rows to ${outFile}`);
