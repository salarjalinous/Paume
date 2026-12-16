import { buildIcs, icsEscape, icsFold } from '@/lib/hits/ics';

const hit = {
  code: 'Xq7k2mWp9rTa',
  courtName: 'McCarren Tennis Center',
  venueName: 'McCarren Park',
  borough: 'Brooklyn',
  startsAt: new Date('2026-12-19T14:00:00Z'),
  durationMin: 90,
};

describe('add to calendar (.ics)', () => {
  const ics = buildIcs(hit, new Date('2026-12-16T15:04:05.678Z'));
  const lines = ics.split('\r\n');

  it('is one event in UTC with CRLF line ends', () => {
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('BEGIN:VEVENT');
    expect(lines).toContain('DTSTART:20261219T140000Z');
    expect(lines).toContain('DTEND:20261219T153000Z');
    expect(lines).toContain('DTSTAMP:20261216T150405Z');
    expect(lines).toContain('UID:Xq7k2mWp9rTa@playpaume.com');
    expect(lines).toContain('STATUS:CONFIRMED');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });

  it('names the public court and borough, nothing more precise', () => {
    expect(lines).toContain('SUMMARY:Tennis at McCarren Park');
    expect(lines).toContain('LOCATION:McCarren Park\\, McCarren Tennis Center\\, Brooklyn');
    expect(ics).toContain('URL:https://playpaume.com/h/Xq7k2mWp9rTa');
    expect(ics).not.toMatch(/GEO:|-?\d{2}\.\d{4}/);
  });

  it('marks a cancelled hit', () => {
    expect(buildIcs({ ...hit, cancelled: true })).toContain('STATUS:CANCELLED');
  });

  it('escapes text and folds long lines', () => {
    expect(icsEscape('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const folded = icsFold(`DESCRIPTION:${'x'.repeat(150)}`);
    expect(folded.split('\r\n').every((l) => l.length <= 74)).toBe(true);
    expect(folded.split('\r\n')[1].startsWith(' ')).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(`DESCRIPTION:${'x'.repeat(150)}`);
  });
});
