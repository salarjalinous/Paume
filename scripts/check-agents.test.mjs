import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkTeam } from './check-agents.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

function withCopy(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'paume-agents-'));
  cpSync(join(repo, '.claude'), join(dir, '.claude'), { recursive: true });
  try {
    mutate(dir);
    return checkTeam(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function edit(dir, rel, fn) {
  const p = join(dir, rel);
  writeFileSync(p, fn(readFileSync(p, 'utf8')));
}

test('the committed team is valid', () => {
  assert.deepEqual(checkTeam(repo), []);
});

test('rejects a name that does not match the filename', () => {
  const errors = withCopy((d) => edit(d, '.claude/agents/copywriter.md', (t) => t.replace('name: copywriter', 'name: writer')));
  assert.ok(errors.some((e) => e.includes('does not match filename')));
});

test('rejects a reporting line the head does not list', () => {
  const errors = withCopy((d) =>
    edit(d, '.claude/agents/copywriter.md', (t) => t.replace('**Reports to:** growth-lead', '**Reports to:** design-lead')),
  );
  assert.ok(errors.some((e) => e.includes('design-lead does not list copywriter')));
  assert.ok(errors.some((e) => e.includes('copywriter does not report to growth-lead')));
});

test('rejects write tools on a read-only reviewer', () => {
  const errors = withCopy((d) =>
    edit(d, '.claude/agents/privacy-counsel.md', (t) => t.replace('tools: Read,', 'tools: Edit, Read,')),
  );
  assert.ok(errors.some((e) => e.includes('read-only reviewer has write tools')));
});

test('rejects em dashes', () => {
  const errors = withCopy((d) => edit(d, '.claude/agents/ux-designer.md', (t) => `${t}\nA \u2014 B\n`));
  assert.ok(errors.some((e) => e.includes('em dash')));
});

test('rejects an agent missing from the org chart', () => {
  const errors = withCopy((d) =>
    writeFileSync(
      join(d, '.claude/agents/data-analyst.md'),
      '---\nname: data-analyst\ndescription: Use for Paume analytics questions and dashboards, reporting to growth.\nmodel: inherit\n---\nRead `.claude/skills/paume-standards/SKILL.md`.\n**Reports to:** growth-lead.\nEnd with the handoff block.\n',
    ),
  );
  assert.ok(errors.some((e) => e.includes('data-analyst is not on the chart')));
});

test('requires design agents to load the design guideline', () => {
  const errors = withCopy((d) => edit(d, '.claude/agents/ux-designer.md', (t) => t.replaceAll('design-taste.md', 'taste.md')));
  assert.ok(errors.some((e) => e.includes('ux-designer.md: design agent does not load design-taste.md')));
});
