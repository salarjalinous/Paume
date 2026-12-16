import { hitLink, hitPlace } from './planner';

/**
 * An iCalendar file (RFC 5545) for one hit, for "Add to calendar". Times are UTC, so every
 * calendar shows them in its own zone. The location is the public court's name and borough,
 * nothing more precise (docs/specs/hits.md section 3).
 */
export type IcsHit = {
  code: string;
  courtName: string;
  venueName?: string | null;
  borough?: string | null;
  startsAt: Date;
  durationMin: number;
  cancelled?: boolean;
};

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Escapes TEXT values: backslash, semicolon, comma and newlines. */
export function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line at 73 characters, continuing with a space (RFC 5545 section 3.1). */
export function icsFold(line: string): string {
  const chunks: string[] = [];
  for (let i = 0; i < line.length; i += 73) chunks.push(line.slice(i, i + 73));
  return chunks.join('\r\n ');
}

export function buildIcs(h: IcsHit, now: Date = new Date()): string {
  const end = new Date(h.startsAt.getTime() + h.durationMin * 60_000);
  const place = hitPlace(h);
  const where = [place, h.venueName && h.venueName !== h.courtName ? h.courtName : null, h.borough]
    .filter(Boolean)
    .join(', ');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Paume//Plan a hit//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${h.code}@playpaume.com`,
    `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(h.startsAt)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:${icsEscape(`Tennis at ${place}`)}`,
    `LOCATION:${icsEscape(where)}`,
    `DESCRIPTION:${icsEscape(`Planned on Paume. ${hitLink(h.code)}`)}`,
    `URL:${hitLink(h.code)}`,
    `STATUS:${h.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(icsFold).join('\r\n')}\r\n`;
}
