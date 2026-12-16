# Moderator runbook (launch week)

Status: draft 2026-12-16, from counsel's review. **Needs attorney review** before anyone relies on it, especially the child safety, emergency disclosure and law enforcement sections.

Risk review, not legal advice. Confirm with a licensed attorney before relying on it.

Who this is for: the founder and the moderators listed in `public.moderators`. The public promise this runbook keeps is on playpaume.com/guidelines: "We aim to review reports within 24 hours, and reports about safety, stalking or anyone under 18 come first. If you are in danger, call 911."

## 1. Before January 3 (submission)

| Step | How | Done when |
| --- | --- | --- |
| Add 2 moderators besides the founder | `insert into public.moderators (user_id) select id from public.profiles where username = '<name>';` (`docs/setup.md`, Moderation) | Three people can open the moderator queue |
| Test the alert email | Set `MODERATION_EMAILS` to every moderator, then file a report from a test account | Every moderator got the email within a few minutes |
| Seed the word filter | Add terms to `public.blocked_terms` (slurs, sexual terms, threats, common spellings that dodge the filter). Lowercase, letters and digits only | A test tip with a listed word is held, and a test username is refused |
| Register with NCMEC as an electronic service provider | NCMEC's CyberTipline registration for electronic service providers. Record the login in the founder's password manager, not in the repo | Paume can file a CyberTipline report |
| Set up the evidence folder | An encrypted folder that only moderators and the founder can open, with sharing outside that group turned off | Folder exists, access list checked |

Never put apparent child sexual abuse material in the evidence folder, in email, or in chat. Preserve it in place (section 3).

## 2. Daily inbox

Check the queue and hello@playpaume.com at least twice a day in launch week. Work in this order:

1. Child safety (anyone who seems under 18 being contacted, sexual content involving a minor, a hit aimed at a minor).
2. Stalking (someone following, tracking or finding a player, a hit used to reach someone).
3. Threats of violence or self-harm.
4. Everything else: hate, harassment, spam, impersonation, fake check-ins, rating abuse, held tips.

Record every action in the moderator tools so it lands in the moderation log. Keep notes factual: what you saw, what you did, when.

## 3. Child safety

Applies to apparent child sexual exploitation, including sexual content involving a minor and an adult trying to meet or entice a minor.

1. **Do not delete anything, and do not tip off the account.** No message to the user, no visible warning.
2. **Hold the account** so its content and records are kept even if the user deletes the account.
3. **Suspend the account.**
4. **File a CyberTipline report** with NCMEC as soon as reasonably possible (18 U.S.C. 2258A). Include the username, account id, what was seen and when, and the relevant records. Do not download or forward images beyond what the report needs.
5. **Record the CyberTipline report id** in the moderation log and the evidence folder (the id and notes, never the material itself).
6. **Keep the held records for 1 year** from the report, longer if law enforcement asks (section 7).

Tell the founder the same day. Attorney to confirm what must be reported and what may be kept.

## 4. Imminent danger

When a report suggests someone may be about to be seriously hurt:

1. **Call 911** (or the local emergency number where the person is) with what you know.
2. If police ask for account information because of the emergency, you may disclose it under the emergency exceptions of the Stored Communications Act (18 U.S.C. 2702(b)(8) for content; 2702(c)(4) for other records). Disclose only what the emergency needs, and record who asked, when, what you gave, and why you believed it was an emergency.
3. Hold the accounts involved and tell the founder at once.

## 5. Stalking, or a hit gone wrong

1. Suspend the reported account.
2. Take down its tips.
3. End any hit it hosts or has joined.
4. Hold the account and the reporter's report.
5. Reply to the reporter: what you did (without details about the other account), how to block, and "If you are in danger, call 911."

## 6. Hate or harassment

Reports of hate are reviewed like any other report.

1. Take down the content.
2. Suspend repeat offenders. A first offense that is a slur or a threat can mean suspension at once.
3. Pause Friends on an account when the abuse came through Friends, hits or tips.

## 7. Appeals and law enforcement

**Appeals.** A user may appeal to hello@playpaume.com. Answer within 7 days. A second moderator who did not make the first decision reviews it. Record the outcome.

**Law enforcement requests.**

- Except in an emergency (section 4), give account information only in response to valid legal process (a subpoena, court order or warrant, as the law requires for the kind of information). Send every request to the founder, who checks it with an attorney before anything is disclosed.
- **Preservation requests** under 18 U.S.C. 2703(f): preserve the named records for 90 days, renewable once for another 90 days on request. Hold the account and record the request, its date and the expiry.
- Precise check-in locations are deleted after 30 days. A preservation request that arrives in time must stop that deletion for the named account.

## 8. Weekly metrics

Every Monday, the founder records in the evidence folder:

| Metric | Why |
| --- | --- |
| Reports received, by reason | Load and trends |
| Median and longest time to first review | Keeps the 24-hour aim honest |
| Reports about safety, stalking or minors, and time to first review for each | These come first |
| Actions taken (content removed, Friends paused, suspended, closed) | Consistency |
| Tips held by the word filter, and how many were released | Tune `blocked_terms` |
| Appeals, and how many were reversed | Decision quality |
| CyberTipline reports, emergency disclosures, legal requests | Legal record |

## Open

1. Attorney review of sections 3, 4 and 7 before launch.
2. The hold and suspend actions come from the Batch 6 safety work (moderator screens); match the step names here to those screens once they land.
3. Confirm that a hold also stops the 30-day purge of precise check-in locations for that account. Until it does, a preservation request needs a manual step from the founder before the purge runs.
4. Who covers the queue when the founder is away.
