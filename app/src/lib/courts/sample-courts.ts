import { inSeason, NYC_PARKS_SEASON } from '@/lib/courts/season';
import type { Court } from '@/lib/courts/types';

/**
 * Development catalog for builds without Supabase. Coordinates are approximate
 * (to roughly 50 m) and court details are from public descriptions, not
 * verified on site. The seeded `courts` table replaces this in every real
 * build; never ship these rows as data.
 */
const parks = inSeason(NYC_PARKS_SEASON.open, NYC_PARKS_SEASON.close, new Date());

const base = {
  reviewStatus: 'approved',
  status: 'open',
  bookingUrl: null,
  sourceName: 'Example court for preview builds, details not verified',
  sourceUrl: null,
  sourceLicense: 'sample, not for release',
} as const;

export const SAMPLE_COURTS: readonly Court[] = [
  {
    ...base,
    id: 'sample-central-park-tennis-center',
    name: 'Central Park Tennis Center',
    location: { latitude: 40.7896, longitude: -73.9624 },
    courtCount: 26,
    surfaces: ['green_clay', 'hard'],
    indoor: false,
    lit: false,
    access: 'permit',
    inSeason: parks,
    borough: 'Manhattan',
  },
  {
    ...base,
    id: 'sample-riverside-96',
    name: 'Riverside Park, 96th Street courts',
    location: { latitude: 40.7962, longitude: -73.9762 },
    courtCount: 10,
    surfaces: ['green_clay'],
    indoor: false,
    lit: false,
    access: 'permit',
    inSeason: parks,
    borough: 'Manhattan',
  },
  {
    ...base,
    id: 'sample-mccarren',
    name: 'McCarren Park tennis courts',
    location: { latitude: 40.7208, longitude: -73.9507 },
    courtCount: 7,
    surfaces: ['hard'],
    indoor: false,
    lit: true,
    access: 'permit',
    inSeason: parks,
    borough: 'Brooklyn',
  },
  {
    ...base,
    id: 'sample-fort-greene',
    name: 'Fort Greene Park tennis courts',
    location: { latitude: 40.6914, longitude: -73.9762 },
    courtCount: 6,
    surfaces: ['hard'],
    indoor: false,
    lit: false,
    access: 'permit',
    inSeason: parks,
    borough: 'Brooklyn',
  },
  {
    ...base,
    id: 'sample-usta-bjk',
    name: 'USTA Billie Jean King National Tennis Center',
    location: { latitude: 40.7499, longitude: -73.8462 },
    courtCount: null,
    surfaces: ['hard'],
    indoor: true,
    lit: true,
    access: 'pay_and_play',
    inSeason: true,
    borough: 'Queens',
  },
];
