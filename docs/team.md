# The Paume agent team

Claude Code loads these automatically in any session opened on this repo: agent definitions from `.claude/agents/`, and the shared `paume-standards` skill from `.claude/skills/paume-standards/`. The full org chart, routing table, ship review, launch risk register, and design taste guideline (no AI design slop) live in that skill's `references/` folder.

## Who reports to whom

| Department | Head | Specialists |
| --- | --- | --- |
| Office of the founder | chief-of-staff (reports to Salar; Salar talks to it, it delegates) | |
| Engineering | engineering-lead | mobile-engineer, backend-engineer, verification-engineer, release-engineer, data-scientist |
| Security and trust | security-trust-lead | appsec-engineer, privacy-engineer, trust-safety-moderator* |
| Legal | general-counsel* | privacy-counsel*, ip-counsel*, platform-policy-reviewer* |
| Courts and community | courts-lead | court-data-researcher, ratings-integrity-reviewer* |
| Design | design-lead | ux-designer, brand-designer, tennis-pro* |
| Growth | growth-lead | launch-marketer, copywriter |
| Finance and operations | finance-ops-lead | |

\* Read-only: reviews and returns exact fixes, cannot edit files. Every head reports to chief-of-staff.

## How to use it

| You want | Say |
| --- | --- |
| A plan for something big | "Chief of staff: plan ratings end to end" |
| Status against Jan 10 | "Chief of staff: status" |
| A pre-submission gate | "Chief of staff: run the ship review" |
| One specialist | "Have the court-data-researcher review the Parks mapping" |
| A courtside usability pass | "Tennis-pro: walk the check-in and rating flow" |
| Check a number or a threshold | "Data-scientist: audit the court score for Central Park" |
| A risk check on copy | "Platform-policy-reviewer and general-counsel: review the store listing" |

To make the chief of staff the main session (so it can dispatch specialists itself), start Claude Code with `claude --agent chief-of-staff`.

## How the hierarchy works in practice

Claude Code subagents cannot start other subagents. So heads plan and review, and the main session dispatches the specialists they name, in parallel where the plan allows. Every agent reads `paume-standards` first and ends with the same handoff block, so work passes cleanly between agents with no shared memory.

## Changing the team

Add or edit a file in `.claude/agents/`, update the reporting lines on both sides, and add the agent to `references/org-chart.md`. `node scripts/check-agents.mjs` (run in CI by the `agents` job) fails if names, reporting lines, the org chart, or read-only tool limits disagree, or if any file contains an em dash.
