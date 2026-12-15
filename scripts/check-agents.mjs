#!/usr/bin/env node
// Validates the Paume agent team in .claude/agents and the paume-standards skill.
// Usage: node scripts/check-agents.mjs [repoRoot]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const READ_ONLY = new Set([
  'general-counsel',
  'privacy-counsel',
  'ip-counsel',
  'platform-policy-reviewer',
  'ratings-integrity-reviewer',
  'trust-safety-moderator',
  'tennis-pro',
]);
const DESIGN_AGENTS = ['design-lead', 'ux-designer', 'brand-designer', 'tennis-pro', 'launch-marketer', 'mobile-engineer'];
const WRITE_TOOLS = ['Edit', 'Write', 'Bash', 'NotebookEdit'];
const EM_DASH = '\u2014';

export function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  const data = {};
  for (const line of match[1].split('\n')) {
    const kv = /^([a-zA-Z_-]+):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].trim();
  }
  return { data, body: match[2] };
}

function namesIn(line) {
  return [...line.matchAll(/[a-z]+(?:-[a-z]+)+|\b[a-z]{4,}\b/g)].map((m) => m[0]);
}

export function checkTeam(root) {
  const errors = [];
  const agentsDir = join(root, '.claude', 'agents');
  const skillDir = join(root, '.claude', 'skills', 'paume-standards');
  if (!existsSync(agentsDir)) return [`missing ${agentsDir}`];

  const agents = new Map();
  for (const file of readdirSync(agentsDir).filter((f) => f.endsWith('.md')).sort()) {
    const name = basename(file, '.md');
    const text = readFileSync(join(agentsDir, file), 'utf8');
    if (text.includes(EM_DASH)) errors.push(`${file}: contains an em dash`);
    const fm = parseFrontmatter(text);
    if (!fm) {
      errors.push(`${file}: missing frontmatter`);
      continue;
    }
    const { data, body } = fm;
    if (data.name !== name) errors.push(`${file}: name "${data.name}" does not match filename`);
    if (!data.description || data.description.length < 40) errors.push(`${file}: description missing or too short`);
    if (!data.model) errors.push(`${file}: model missing`);
    if (!body.includes('paume-standards/SKILL.md')) errors.push(`${file}: does not load the paume-standards skill`);
    if (DESIGN_AGENTS.includes(name) && !body.includes('design-taste.md')) errors.push(`${file}: design agent does not load design-taste.md`);
    if (!body.includes('handoff block')) errors.push(`${file}: does not end with the handoff block`);
    const reports = /\*\*Reports to:\*\*\s*([^\n]+)/.exec(body);
    const direct = /\*\*Direct reports:\*\*\s*([^\n]+)/.exec(body);
    agents.set(name, {
      file,
      data,
      reportsTo: reports ? namesIn(reports[1])[0] ?? reports[1] : null,
      reportsLine: reports ? reports[1] : '',
      direct: direct ? namesIn(direct[1]) : [],
    });
  }

  for (const [name, a] of agents) {
    if (!a.reportsLine) {
      errors.push(`${a.file}: missing "**Reports to:**" line`);
    } else if (name === 'chief-of-staff') {
      if (!/Salar/.test(a.reportsLine)) errors.push(`${a.file}: chief-of-staff must report to Salar`);
    } else if (!agents.has(a.reportsTo)) {
      errors.push(`${a.file}: reports to unknown agent "${a.reportsTo}"`);
    } else if (!agents.get(a.reportsTo).direct.includes(name)) {
      errors.push(`${a.file}: ${a.reportsTo} does not list ${name} as a direct report`);
    }
    for (const d of a.direct) {
      if (!agents.has(d)) errors.push(`${a.file}: direct report "${d}" has no agent file`);
      else if (agents.get(d).reportsTo !== name) errors.push(`${a.file}: ${d} does not report to ${name}`);
    }
    const tools = a.data.tools ? a.data.tools.split(',').map((t) => t.trim()) : null;
    if (READ_ONLY.has(name)) {
      if (!tools) errors.push(`${a.file}: read-only reviewer must declare tools`);
      else if (tools.some((t) => WRITE_TOOLS.includes(t))) errors.push(`${a.file}: read-only reviewer has write tools`);
    }
  }
  for (const name of READ_ONLY) if (!agents.has(name)) errors.push(`read-only reviewer ${name} has no agent file`);

  const skillPath = join(skillDir, 'SKILL.md');
  if (!existsSync(skillPath)) {
    errors.push('missing .claude/skills/paume-standards/SKILL.md');
  } else {
    const skill = parseFrontmatter(readFileSync(skillPath, 'utf8'));
    if (!skill || skill.data.name !== 'paume-standards') errors.push('SKILL.md: name must be paume-standards');
  }
  const refsDir = join(skillDir, 'references');
  for (const ref of ['org-chart.md', 'ship-review.md', 'risk-register.md', 'design-taste.md']) {
    const p = join(refsDir, ref);
    if (!existsSync(p)) {
      errors.push(`missing references/${ref}`);
      continue;
    }
    const text = readFileSync(p, 'utf8');
    if (text.includes(EM_DASH)) errors.push(`references/${ref}: contains an em dash`);
    if (ref === 'org-chart.md') {
      for (const name of agents.keys()) {
        if (!text.includes(name)) errors.push(`org-chart.md: agent ${name} is not on the chart`);
      }
      const tree = text.split('## Routing table')[0];
      for (const m of tree.matchAll(/[├└]── ([a-z-]+)/g)) {
        if (!agents.has(m[1])) errors.push(`org-chart.md: ${m[1]} has no agent file`);
      }
    }
  }
  if (existsSync(skillPath) && readFileSync(skillPath, 'utf8').includes(EM_DASH)) errors.push('SKILL.md: contains an em dash');
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), '..', '..'));
  const errors = checkTeam(root);
  if (errors.length) {
    console.error(errors.map((e) => `- ${e}`).join('\n'));
    process.exit(1);
  }
  console.log('Agent team OK');
}
