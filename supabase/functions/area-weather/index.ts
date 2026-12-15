// Hourly NWS playing weather per NYC borough for the Home page (see handler.ts).
// Deployed with --no-verify-jwt: pg_cron calls it through pg_net with the x-cron-secret
// header, which is checked against the Vault secret the migration created, never an API key.
import { createClient } from '@supabase/supabase-js';

import { type Grid, handleAreaWeather } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

type GridRow = {
  area: string;
  grid_id: string;
  grid_x: number;
  grid_y: number;
  forecast_hourly_url: string;
  forecast_grid_url: string | null;
  checked_at: string;
};

Deno.serve((req) =>
  handleAreaWeather(req, {
    async checkSecret(secret) {
      const { data, error } = await admin.rpc('area_weather_secret_ok', { p_secret: secret });
      if (error) throw new Error(`area_weather_secret_ok: ${error.message}`);
      return data as boolean | null;
    },
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
    async loadGrids() {
      const { data, error } = await admin.from('area_weather_grid').select(
        'area, grid_id, grid_x, grid_y, forecast_hourly_url, forecast_grid_url, checked_at',
      );
      if (error) throw new Error(`area_weather_grid: ${error.message}`);
      const grids: Record<string, Grid> = {};
      for (const r of (data ?? []) as GridRow[]) {
        grids[r.area] = {
          gridId: r.grid_id,
          gridX: r.grid_x,
          gridY: r.grid_y,
          forecastHourlyUrl: r.forecast_hourly_url,
          forecastGridUrl: r.forecast_grid_url,
          checkedAt: r.checked_at,
        };
      }
      return grids;
    },
    async saveGrid(area, g) {
      const { error } = await admin.from('area_weather_grid').upsert({
        area,
        grid_id: g.gridId,
        grid_x: g.gridX,
        grid_y: g.gridY,
        forecast_hourly_url: g.forecastHourlyUrl,
        forecast_grid_url: g.forecastGridUrl,
        checked_at: g.checkedAt,
      }, { onConflict: 'area' });
      if (error) throw new Error(`area_weather_grid: ${error.message}`);
    },
    async saveWeather(row) {
      const { error } = await admin.from('area_weather').upsert(row, { onConflict: 'area' });
      if (error) throw new Error(`area_weather: ${error.message}`);
    },
  })
);
