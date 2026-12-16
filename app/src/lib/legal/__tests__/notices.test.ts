import fs from 'fs';
import path from 'path';

import { FONT_NOTICES, licenseCounts, OFL_TEXT, PACKAGE_NOTICES, packageUrl } from '@/lib/legal/notices';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildLicenses, readLock, render, OUT } = require('../../../../scripts/licenses.js');

const APP = path.join(__dirname, '..', '..', '..', '..');

describe('open source notices', () => {
  it('the checked-in package list matches package-lock.json (run `npm run licenses` after a dependency change)', () => {
    expect(fs.readFileSync(OUT, 'utf8')).toBe(render(buildLicenses(readLock())));
  });

  it('lists production packages only, each once, with a licence', () => {
    const names = PACKAGE_NOTICES.map((p) => `${p.name}@${p.version}`);
    expect(new Set(names).size).toBe(names.length);
    expect(PACKAGE_NOTICES.some((p) => p.name === 'react-native')).toBe(true);
    expect(PACKAGE_NOTICES.some((p) => p.name === 'jest')).toBe(false);
    for (const p of PACKAGE_NOTICES) expect(p.license).toBeTruthy();
    expect(licenseCounts()[0].license).toBe('MIT');
    expect(packageUrl({ name: '@supabase/supabase-js', version: '2.1.0' })).toBe(
      'https://www.npmjs.com/package/@supabase/supabase-js/v/2.1.0',
    );
  });

  it('builds from a lockfile, skipping dev and linked packages', () => {
    const list = buildLicenses({
      packages: {
        '': { name: 'paume-app' },
        'node_modules/a': { version: '1.0.0', license: 'MIT' },
        'node_modules/b': { version: '2.0.0', license: 'ISC', dev: true },
        'node_modules/c/node_modules/a': { version: '0.9.0', license: 'MIT' },
        'node_modules/d': { version: '1.0.0', license: { type: 'BSD' } },
        'node_modules/e': { link: true },
      },
    });
    expect(list).toEqual([
      { name: 'a', version: '0.9.0', license: 'MIT' },
      { name: 'a', version: '1.0.0', license: 'MIT' },
      { name: 'd', version: '1.0.0', license: 'See package' },
    ]);
  });

  it('names every font family the root layout loads, with its OFL copyright line', () => {
    const layout = fs.readFileSync(path.join(APP, 'src', 'app', '_layout.tsx'), 'utf8');
    const families = new Set([...layout.matchAll(/@expo-google-fonts\/([a-z-]+)\//g)].map((m) => m[1]));
    const slug = (n: string) => n.toLowerCase().replace(/\s+/g, '-');
    for (const f of families) expect(FONT_NOTICES.map((n) => slug(n.name))).toContain(f);
    for (const f of FONT_NOTICES.filter((n) => families.has(slug(n.name)))) {
      const licence = fs.readFileSync(path.join(APP, 'node_modules', '@expo-google-fonts', slug(f.name), 'LICENSE_FONT'), 'utf8');
      expect(licence.split('\n')[0].trim()).toBe(f.copyright);
      expect(f.license).toBe('SIL Open Font License, Version 1.1');
    }
    expect(OFL_TEXT.startsWith('SIL OPEN FONT LICENSE Version 1.1')).toBe(true);
    expect(OFL_TEXT).toContain('PERMISSION & CONDITIONS');
  });
});
