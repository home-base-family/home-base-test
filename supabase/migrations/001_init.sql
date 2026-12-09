-- Home Base Test: layer 1 (database, access rules, sign-in lock)
-- Run once in the Supabase SQL editor. Safe to re-run.
-- The two allowed email addresses are NOT in this file: they are added
-- separately (see README, "Allow-list"), so no personal data is in the repo.

-- 1. Allow-list of the two people -------------------------------------------
create table if not exists public.allowed_users (
  email  text primary key check (email = lower(email)),
  person text not null unique check (person in ('zainab', 'hussain'))
);
alter table public.allowed_users enable row level security;
-- No policies: nobody can read or change it through the API.

-- Is the signed-in user on the allow-list?
create or replace function public.is_allowed()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.allowed_users
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- Which person is signed in ('zainab' or 'hussain'), or null.
create or replace function public.my_person()
returns text language sql stable security definer set search_path = '' as $$
  select person from public.allowed_users
  where email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

revoke all on function public.is_allowed() from public, anon;
revoke all on function public.my_person() from public, anon;
grant execute on function public.is_allowed() to authenticated, service_role;
grant execute on function public.my_person() to authenticated, service_role;

-- 2. Tables -----------------------------------------------------------------
create table if not exists public.notes (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  author     text not null check (char_length(author) between 1 and 100),
  body       text not null check (char_length(body) between 1 and 5000),
  space      text not null check (space in ('zainab', 'hussain', 'shared'))
);
create index if not exists notes_created_at_idx on public.notes (created_at desc);
create index if not exists notes_space_idx on public.notes (space, created_at desc);
create index if not exists notes_author_idx on public.notes (author);

create table if not exists public.notes_restore_test (
  id         bigint primary key,
  created_at timestamptz not null,
  author     text not null,
  body       text not null,
  space      text not null check (space in ('zainab', 'hussain', 'shared'))
);

create table if not exists public.checks (
  id     bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  name   text not null,
  passed boolean not null,
  detail text,
  ms     integer
);
create index if not exists checks_name_idx on public.checks (name, ran_at desc);

-- One row per "Run Claude now" press: powers the 60-second lock and the status line.
create table if not exists public.fire_log (
  id          bigint generated always as identity primary key,
  fired_at    timestamptz not null default now(),
  person      text not null check (person in ('zainab', 'hussain')),
  ok          boolean,
  detail      text,
  session_url text
);
create index if not exists fire_log_person_idx on public.fire_log (person, fired_at desc);

-- 3. Row Level Security -----------------------------------------------------
alter table public.notes              enable row level security;
alter table public.notes_restore_test enable row level security;
alter table public.checks             enable row level security;
alter table public.fire_log           enable row level security;

drop policy if exists "allow-list reads and writes notes" on public.notes;
create policy "allow-list reads and writes notes" on public.notes
  for all to authenticated
  using ((select public.is_allowed()))
  with check ((select public.is_allowed()));

drop policy if exists "allow-list reads restore table" on public.notes_restore_test;
create policy "allow-list reads restore table" on public.notes_restore_test
  for select to authenticated using ((select public.is_allowed()));

drop policy if exists "allow-list reads checks" on public.checks;
create policy "allow-list reads checks" on public.checks
  for select to authenticated using ((select public.is_allowed()));

drop policy if exists "allow-list reads fire log" on public.fire_log;
create policy "allow-list reads fire log" on public.fire_log
  for select to authenticated using ((select public.is_allowed()));

-- Table access for the API (new tables are not exposed automatically).
revoke all on public.notes, public.notes_restore_test, public.checks,
              public.fire_log, public.allowed_users from anon;
grant select, insert, update, delete on public.notes to authenticated;
grant select on public.notes_restore_test, public.checks, public.fire_log to authenticated;
grant all on public.notes, public.notes_restore_test, public.checks,
             public.fire_log, public.allowed_users to service_role;

-- 4. Live updates -----------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['notes', 'checks', 'fire_log'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- 5. Sign-in lock: refuse to create any user not on the allow-list ----------
-- Turned on in Authentication > Hooks > "Before User Created".
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.allowed_users
    where email = lower(coalesce(event -> 'user' ->> 'email', ''))
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This address is not allowed to sign in to Home Base Test.'));
end;
$$;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
