/**
 * Editorial guide "How NYC permits work" (docs/specs/guides.md, Editorial guides). Unlike the
 * winter guides it is not built from the catalog: it explains the NYC Parks tennis permit.
 * Every fact here was read on the NYC Parks pages in PERMIT_GUIDE_SOURCES on
 * PERMIT_GUIDE_CHECKED_ON and is shown with those links and that date. Prices are NYC Parks'
 * own and can change; re-check them each February, with seed/src/prices.ts (same figures).
 */

export type EditorialGuideId = 'permits';

export const EDITORIAL_GUIDE_IDS: readonly EditorialGuideId[] = ['permits'];

export function isEditorialGuideId(s: unknown): s is EditorialGuideId {
  return typeof s === 'string' && (EDITORIAL_GUIDE_IDS as readonly string[]).includes(s);
}

export type EditorialSection = { title: string; paragraphs: string[]; rows?: { label: string; value: string }[] };

export type EditorialSource = { label: string; url: string };

export type EditorialGuide = {
  id: EditorialGuideId;
  title: string;
  blurb: string;
  intro: string;
  sections: EditorialSection[];
  sources: EditorialSource[];
  /** ISO date the facts were last checked against the sources. */
  checkedOn: string;
};

export const PERMIT_GUIDE_CHECKED_ON = '2026-12-16';

export const PERMIT_GUIDE_SOURCES: readonly EditorialSource[] = [
  { label: 'NYC Parks: Tennis permit and court reservation help', url: 'https://www.nycgovparks.org/permits/tennis-permits' },
  { label: 'NYC Parks: Purchase or renew a tennis permit', url: 'https://www.nycgovparks.org/permits/tennis-permits/apply' },
  { label: 'NYC Parks: Tennis court reservations', url: 'https://www.nycgovparks.org/tennisreservation' },
  { label: 'NYC Parks: Tennis at NYC Parks', url: 'https://www.nycgovparks.org/things-to-do/tennis' },
];

/** The ten reservation sites NYC Parks lists (same list as seed NYC_PARKS_RESERVATION_PARKS). */
export const RESERVATION_SITES = [
  'Alley Pond Park',
  'Central Park',
  'Cunningham Park',
  'East River Park',
  'McCarren Park',
  'Mill Pond Park',
  'Queensboro Oval',
  "Randall's Island Park",
  'Riverside Park at 96th Street',
  'Riverside Park at 119th Street',
] as const;

export const PERMIT_GUIDE: EditorialGuide = {
  id: 'permits',
  title: 'How NYC permits work',
  blurb: 'Season and single play permits, prices, and where to buy',
  intro:
    'To play on an NYC Parks outdoor court in season, every player needs a permit. Here is what NYC Parks sells, what it costs, and where to get it.',
  sections: [
    {
      title: 'When you need one',
      paragraphs: [
        'From the first Saturday in April to the Sunday before Thanksgiving, NYC Parks asks every player on an outdoor court for a season permit or a single play permit. By that rule the 2027 season runs April 3 to November 21.',
        'Winter bubbles and indoor clubs sell their own court time instead. Their prices are on each court page in Paume.',
      ],
    },
    {
      title: 'Season permit',
      paragraphs: [
        'Good at any Parks outdoor court until the end of the season. The price and the end date are the same whenever you buy. Permits cannot be refunded or transferred.',
      ],
      rows: [
        { label: 'Adults 18 to 61', value: '$100, or $90 with IDNYC' },
        { label: 'Seniors 62 and up', value: '$20' },
        { label: 'Under 18', value: '$10' },
      ],
    },
    {
      title: 'Single play permit',
      paragraphs: [
        '$15 for one hour at any Parks court in any borough; doubles get two hours. It is good for one use. Buy it online.',
      ],
    },
    {
      title: 'Reserving a court',
      paragraphs: [
        `Ten Parks sites take online reservations: ${RESERVATION_SITES.join(', ')}. A reservation costs $15 per court, per hour, up to seven days ahead and never the same day. Every player still needs a season or single play permit.`,
      ],
    },
    {
      title: 'Where to buy',
      paragraphs: [
        'Online at nycgovparks.org. There are no same-day permits online, and a mailed permit can take up to three weeks, so buy early.',
        'In person at NYC Parks permit offices and at Paragon Sports, 867 Broadway at 18th Street. In 2025, sales opened March 10 at the Arsenal, 830 Fifth Avenue in Central Park (9 AM to 4 PM on weekdays), and March 14 at Paragon (11 AM to 7 PM daily). NYC Parks had not posted 2027 dates when we checked.',
      ],
    },
    {
      title: 'Keep track of it',
      paragraphs: [
        'Add your season permit to the permit wallet in Paume and get one reminder a week before it runs out. Paume keeps only the end date, never the permit number or a photo.',
      ],
    },
  ],
  sources: [...PERMIT_GUIDE_SOURCES],
  checkedOn: PERMIT_GUIDE_CHECKED_ON,
};

export function editorialGuide(id: EditorialGuideId): EditorialGuide {
  switch (id) {
    case 'permits':
      return PERMIT_GUIDE;
  }
}

/** "Checked Dec 16, 2026 on the NYC Parks pages below. Prices are set by NYC Parks and can change." */
export function checkedLine(g: Pick<EditorialGuide, 'checkedOn'>): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(g.checkedOn);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = m ? `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : g.checkedOn;
  return `Checked ${date} on the NYC Parks pages below. Prices are set by NYC Parks and can change.`;
}
