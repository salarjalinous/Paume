/**
 * Writes src/lib/legal/oss-licenses.json: every npm package the app installs for production
 * (not dev tools), with its version and licence, read from package-lock.json alone so the
 * result is the same on every machine. The Open source notices screen in Settings lists it.
 *
 *   npm run licenses
 *
 * A Jest test (src/lib/legal/__tests__/notices.test.ts) rebuilds the list and fails when the
 * checked-in file is out of date, so CI catches a dependency change without a new list.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOCK = path.join(ROOT, 'package-lock.json');
const OUT = path.join(ROOT, 'src', 'lib', 'legal', 'oss-licenses.json');

/** Lockfile v2 or v3 to a sorted, de-duplicated list of { name, version, license }. */
function buildLicenses(lock) {
  const seen = new Map();
  for (const [key, pkg] of Object.entries(lock.packages ?? {})) {
    if (!key || pkg.dev || pkg.devOptional || pkg.link) continue;
    const name = pkg.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const version = pkg.version ?? '';
    const license = typeof pkg.license === 'string' ? pkg.license : 'See package';
    seen.set(`${name}@${version}`, { name, version, license });
  }
  return [...seen.values()].sort((a, b) => (a.name === b.name ? cmp(a.version, b.version) : cmp(a.name, b.name)));
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** One package per line, so a dependency change is a one-line diff. */
function render(list) {
  const rows = list.map((p) => `  ${JSON.stringify(p)}`).join(',\n');
  return `{\n "generatedBy": "npm run licenses",\n "packages": [\n${rows}\n ]\n}\n`;
}

function readLock() {
  return JSON.parse(fs.readFileSync(LOCK, 'utf8'));
}

if (require.main === module) {
  fs.writeFileSync(OUT, render(buildLicenses(readLock())));
  console.log(`wrote ${path.relative(ROOT, OUT)}`);
}

module.exports = { buildLicenses, render, readLock, OUT };
