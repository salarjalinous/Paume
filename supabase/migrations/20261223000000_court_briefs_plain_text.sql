-- Briefs keep plain-text summaries (founder report 2026-12-16): the first weekly run stored
-- some summaries with web search citation tags around quoted words, like
-- <cite index="20-10">...</cite>, and the app showed them as typed. The run now strips
-- them (seed/src/briefs/checks.ts, plainText); this cleans the stored rows the same way,
-- keeping the words, and adds a check so no tag is stored again.

update public.court_briefs
set summary = coalesce(
  nullif(btrim(regexp_replace(regexp_replace(summary, '</?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?/?>', '', 'g'), '\s+', ' ', 'g')), ''),
  'Not much chatter yet.'
)
where summary ~ '</?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?/?>';

alter table public.court_briefs
  add constraint court_briefs_summary_plain_text
  check (summary !~ '</?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?/?>');

comment on constraint court_briefs_summary_plain_text on public.court_briefs is
  'Summaries are plain text: no HTML-like tags (the run strips citation tags before writing).';
