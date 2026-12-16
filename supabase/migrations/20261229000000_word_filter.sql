-- Word filter terms and reserved usernames (counsel review 2026-12-16, items 1 and 9;
-- docs/specs/social-safety.md rule 5).
--
-- blocked_terms was created empty in the social migration, so the filter on usernames, bios,
-- hit notes and tips matched nothing. This seeds a short list of severe terms only: slurs,
-- explicit sexual terms and child exploitation terms. General swearing is not on it. Trust and
-- safety keeps the list in the table (service role) and can add terms without a migration; the
-- words are not repeated in docs.
--
-- Matching, from text_is_allowed:
--   word  the term as a whole word (or the whole text with separators removed), on the text as
--         typed and again with common character swaps (0 o, 1 i, 3 e, 4 a, 5 s, 7 t, @ a, $ s, ! i).
--   part  also anywhere inside a word, for a few terms that never occur inside ordinary words,
--         so "xyz<term>99" is caught as a username.
-- A match refuses a username, bio or hit note, and holds a tip for a moderator (unchanged).

alter table public.blocked_terms
  add column match text not null default 'word' check (match in ('word', 'part'));
-- Terms go into a regular expression, so letters, digits and single spaces only.
alter table public.blocked_terms
  add constraint blocked_terms_plain check (term ~ '^[a-z0-9]+( [a-z0-9]+)*$');

insert into public.blocked_terms (term, match) values
  -- Racial and ethnic slurs.
  ('nigger', 'part'), ('nigga', 'part'), ('niggers', 'word'), ('niggas', 'word'), ('niggaz', 'word'),
  ('sandnigger', 'word'), ('chink', 'word'), ('chinks', 'word'), ('gook', 'word'), ('gooks', 'word'),
  ('spic', 'word'), ('spics', 'word'), ('spick', 'word'), ('wetback', 'word'), ('wetbacks', 'word'),
  ('kike', 'word'), ('kikes', 'word'), ('beaner', 'word'), ('beaners', 'word'), ('coon', 'word'),
  ('coons', 'word'), ('raghead', 'word'), ('ragheads', 'word'), ('towelhead', 'word'), ('towelheads', 'word'),
  ('paki', 'word'), ('pakis', 'word'), ('jigaboo', 'word'), ('porchmonkey', 'word'), ('junglebunny', 'word'),
  ('zipperhead', 'word'), ('redskin', 'word'), ('redskins', 'word'), ('squaw', 'word'), ('dago', 'word'),
  ('wop', 'word'),
  -- Homophobic, transphobic and ableist slurs.
  ('faggot', 'part'), ('faggots', 'word'), ('fag', 'word'), ('fags', 'word'), ('dyke', 'word'),
  ('dykes', 'word'), ('tranny', 'word'), ('trannies', 'word'), ('shemale', 'word'), ('retard', 'word'),
  ('retards', 'word'), ('retarded', 'word'), ('mongoloid', 'word'), ('spaz', 'word'),
  -- Hate slogans.
  ('heil hitler', 'word'), ('sieg heil', 'word'), ('1488', 'word'), ('kkk', 'word'), ('white power', 'word'),
  ('gas the jews', 'word'),
  -- Explicit sexual terms.
  ('porn', 'word'), ('porno', 'word'), ('pornhub', 'part'), ('xxx', 'word'), ('blowjob', 'part'),
  ('blowjobs', 'word'), ('handjob', 'part'), ('rimjob', 'part'), ('cumshot', 'part'), ('creampie', 'word'),
  ('gangbang', 'part'), ('bukkake', 'part'), ('dildo', 'word'), ('dildos', 'word'), ('cunt', 'word'),
  ('cunts', 'word'), ('pussy', 'word'), ('cock', 'word'), ('cocks', 'word'), ('tits', 'word'),
  ('titties', 'word'), ('milf', 'word'), ('hentai', 'part'), ('onlyfans', 'part'), ('nudes', 'word'),
  ('sexting', 'word'), ('deepthroat', 'word'), ('anal', 'word'), ('orgy', 'word'), ('orgasm', 'word'),
  ('masturbate', 'part'), ('masturbating', 'word'), ('jerkoff', 'word'), ('jizz', 'word'), ('whore', 'word'),
  ('whores', 'word'), ('slut', 'word'), ('sluts', 'word'), ('rape', 'word'), ('raping', 'word'),
  ('rapist', 'word'),
  -- Child sexual exploitation terms.
  ('pedo', 'word'), ('pedos', 'word'), ('pedophile', 'part'), ('paedophile', 'part'), ('jailbait', 'part'),
  ('loli', 'word'), ('lolicon', 'part'), ('shota', 'word'), ('shotacon', 'part'), ('child porn', 'word'),
  ('childporn', 'part'), ('kiddie porn', 'word'), ('underage nudes', 'word')
on conflict (term) do nothing;

-- As in the social migration, plus character swaps and part matches.
create or replace function public.text_is_allowed(p_text text) returns boolean
language sql stable security definer set search_path = '' as $$
  with v(t) as (
    select lower(p_text)
    union
    select translate(lower(p_text), '013457@$!', 'oieastasi')
  ), n as (
    select regexp_replace(t, '[^a-z0-9]+', ' ', 'g') as spaced, regexp_replace(t, '[^a-z0-9]+', '', 'g') as joined
    from v
  )
  -- Text over 1000 characters is refused unread: every filtered field is far shorter, and a bio
  -- reaches this trigger before its length check, so a huge value would cost seconds of matching.
  select case
    when p_text is null then true
    when char_length(p_text) > 1000 then false
    else not exists (
      select 1 from public.blocked_terms b cross join n
      where n.spaced ~ ('(^| )' || b.term || '( |$)')
         or n.joined = replace(b.term, ' ', '')
         or (b.match = 'part' and n.spaced ~ b.term)
    )
  end
$$;
revoke all on function public.text_is_allowed(text) from public, anon, authenticated;

-- Reserved usernames ---------------------------------------------------------------------------
--
-- The exact list stays (profiles migration). Names that contain one of these are refused too,
-- so "paume_support" or "official_nycparks" cannot pass as staff or a governing body. "usta" is
-- refused at the start or after a digit or underscore only ("usta_nyc", "nyc_usta"), because it
-- sits inside common names such as Mustafa, Gustavo and Augusta. "admin" ignores "badminton".
create function public.username_is_reserved(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name is not null and (
    exists (select 1 from public.reserved_usernames r where r.name = p_name)
    or replace(p_name, 'badminton', '') ~ '(paume|official|support|admin|moderator|nycparks)'
    or p_name ~ '(^|[0-9_])usta'
  )
$$;
revoke all on function public.username_is_reserved(text) from public, anon, authenticated;

create or replace function public.reject_reserved_username() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.username_is_reserved(new.username) then
    raise exception 'username reserved' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.reject_reserved_username() from public, anon, authenticated;

-- As in the profiles migration, so the username screen says no before saving a reserved name
-- or one the word filter refuses.
create or replace function public.username_available(p_username text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.bump_rate('username_check', 30, 200);
  return lower(p_username) ~ '^[a-z0-9_]{3,20}$'
    and not exists (select 1 from public.profiles p where p.username = lower(p_username))
    and not public.username_is_reserved(lower(p_username))
    and public.text_is_allowed(lower(p_username));
end;
$$;
