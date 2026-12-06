-- No-Fly Zone database: run this whole file once in Supabase > SQL Editor > New query > Run.
-- It shares one Supabase project with Supply Line: the profiles section below is the same as Supply Line's
-- (players keep one name across both games), and No-Fly Zone's own tables all start with nfz_.
-- Safe to run again, and safe to run before or after Supply Line's schema.sql: it only creates what is missing and
-- replaces functions, triggers, policies and views.

-- ---------- profiles: one row per signed-in player, created automatically on first sign-in ----------
-- Nothing is copied from the sign-in provider: every player starts as Player-xxxx and picks the name shown on leaderboards.
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default 'Player' check (char_length(display_name) between 1 and 24),
  created_at timestamptz not null default now()
);
alter table public.profiles drop column if exists avatar_url; -- earlier versions stored the sign-in picture here; it was never shown
alter table public.profiles enable row level security;
drop policy if exists "profiles are readable by everyone" on public.profiles;
create policy "profiles are readable by everyone" on public.profiles for select using (true);
drop policy if exists "players update their own profile" on public.profiles;
create policy "players update their own profile" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
revoke update on public.profiles from anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name) values (new.id, 'Player-' || left(replace(new.id::text, '-', ''), 4))
  on conflict (id) do nothing;
  return new;
exception when others then
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing; -- never block a sign-in over a profile detail
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();
-- players who signed in before this file was run still get a profile
insert into public.profiles (id, display_name)
select u.id, 'Player-' || left(replace(u.id::text, '-', ''), 4) from auth.users u on conflict (id) do nothing;

-- ---------- nfz_runs: every uploaded run with its replay; the checker fills in status, wave, kills and reason ----------
create table if not exists public.nfz_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  sim_version int not null,
  seed bigint not null,
  daily date,
  commander text,
  claimed_wave int not null,
  kills int,
  replay jsonb not null,
  public boolean not null default true,
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  wave int,
  reason text,
  checked_at timestamptz,
  constraint nfz_replay_size check (octet_length(replay::text) < 600000)
);
create index if not exists nfz_runs_pending on public.nfz_runs (created_at) where status = 'pending';
create index if not exists nfz_runs_daily on public.nfz_runs (daily, sim_version, wave desc) where status = 'verified' and daily is not null;
create index if not exists nfz_runs_user on public.nfz_runs (user_id, created_at desc);
alter table public.nfz_runs enable row level security;
drop policy if exists "nfz read own or public runs" on public.nfz_runs;
create policy "nfz read own or public runs" on public.nfz_runs for select using (public or auth.uid() = user_id);
drop policy if exists "nfz players add their own runs" on public.nfz_runs;
create policy "nfz players add their own runs" on public.nfz_runs for insert with check (auth.uid() = user_id);
drop policy if exists "nfz players change their own runs" on public.nfz_runs;
create policy "nfz players change their own runs" on public.nfz_runs for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "nfz players delete their own runs" on public.nfz_runs;
create policy "nfz players delete their own runs" on public.nfz_runs for delete using (auth.uid() = user_id);
-- players may only flip the public flag; status, wave, kills and reason are written by the checker (service role)
revoke update on public.nfz_runs from anon, authenticated;
grant update (public) on public.nfz_runs to authenticated;

create or replace function public.nfz_runs_before_insert() returns trigger language plpgsql as $$
begin
  new.status := 'pending'; new.wave := null; new.kills := null; new.reason := null; new.checked_at := null; new.created_at := now();
  return new;
end; $$;
drop trigger if exists nfz_runs_before_insert on public.nfz_runs;
create trigger nfz_runs_before_insert before insert on public.nfz_runs for each row execute procedure public.nfz_runs_before_insert();

-- a light brake on spam: at most 60 uploads per player per hour
create or replace function public.nfz_runs_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.nfz_runs where user_id = new.user_id and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Too many runs uploaded in the last hour';
  end if;
  return new;
end; $$;
drop trigger if exists nfz_runs_rate_limit on public.nfz_runs;
create trigger nfz_runs_rate_limit before insert on public.nfz_runs for each row execute procedure public.nfz_runs_rate_limit();

-- ---------- nfz_daily_board: each player's best checked run per daily (and game version), with their name ----------
-- Ranked by wave, then kills, then whoever got there first. Never includes the replay itself.
-- It reads as its owner on purpose, so checked runs show on the board even when their replay is private.
drop view if exists public.nfz_daily_board;
create view public.nfz_daily_board as
  select distinct on (r.daily, r.sim_version, r.user_id)
         r.id, r.user_id, p.display_name, r.daily, r.sim_version, r.seed, r.commander, r.wave, r.kills, r.public, r.created_at,
         count(*) over (partition by r.daily, r.sim_version, r.user_id) as attempts
  from public.nfz_runs r join public.profiles p on p.id = r.user_id
  where r.status = 'verified' and r.daily is not null
  order by r.daily, r.sim_version, r.user_id, r.wave desc, r.kills desc, r.created_at asc;
grant select on public.nfz_daily_board to anon, authenticated;

-- ---------- nfz_saves: one auto-save per signed-in player, written after every wave ----------
-- Holds the run's seed and action log; the game rebuilds the run by replaying it. Only the player can see or change it.
create table if not exists public.nfz_saves (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  updated_at timestamptz not null default now(),
  sim_version int not null,
  seed bigint not null,
  daily date,
  wave int not null,
  replay jsonb not null,
  constraint nfz_save_size check (octet_length(replay::text) < 600000)
);
alter table public.nfz_saves enable row level security;
drop policy if exists "nfz players manage their own save" on public.nfz_saves;
create policy "nfz players manage their own save" on public.nfz_saves for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- table access (row-level security above still decides which rows) ----------
-- Supabase no longer gives its API roles access to new tables automatically, so every role is granted here explicitly.
grant usage on schema public to anon, authenticated, service_role;
grant select, update on public.nfz_runs to service_role;  -- the run checker (GitHub Actions, secret key)
grant select on public.profiles to anon, authenticated;
grant select on public.nfz_runs to anon, authenticated;
grant insert, delete on public.nfz_runs to authenticated;
grant select, insert, update, delete on public.nfz_saves to authenticated;
