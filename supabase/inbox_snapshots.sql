-- ============================================================
-- Optællinger til bemandingsforslaget på statistiksiden
--
-- Gemmer mails og ANTAL personer pr. indbakke to gange om dagen:
--   morning = det, boardet viser kl. 10:30  (optællingen før kl. 9)
--   midday  = det, boardet viser kl. 14:00  (optællingen før 12:15)
-- Ingen navne. Databasen gør det selv, når boardet ændres.
--
-- Kræver stats_access.sql (can_view_stats). Kan køres igen uden at
-- slette noget. Tabel og funktion er ren PostgreSQL; kun adgangen
-- nederst er [SUPABASE].
-- ============================================================

begin;

create table if not exists public.inbox_snapshots (
  log_date     date        not null,
  slot         text        not null check (slot in ('morning', 'midday')),
  email_counts jsonb       not null,
  staffing     jsonb       not null,               -- fx {"Europe": 2}
  counted      boolean     not null default false, -- er der tastet mails?
  updated_at   timestamptz not null default now(),
  primary key (log_date, slot)
);

create or replace function public.take_inbox_snapshot()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  local_now timestamp := now() at time zone 'Europe/Copenhagen';
  today     text      := to_char(local_now, 'YYYY-MM-DD');
  this_slot text;
  board     public.board_meta;
  counts    jsonb;
  has_mail  boolean;
  typed     boolean := false;
  people    jsonb;
begin
  -- Efter kl. 14 hører ændringer ikke længere til en af optællingerne
  if local_now::time >= '14:00' then
    return null;
  end if;
  this_slot := case when local_now::time < '10:30' then 'morning' else 'midday' end;

  -- Én ad gangen, så to samtidige ændringer ikke overser hinanden
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('inbox_snapshots'));

  -- Indtil morgenens nulstilling er færdig, viser boardet stadig gårsdagen.
  -- Det udelukker også weekender, hvor boardet ikke skifter dato.
  select * into board from public.board_meta where id = 'default';
  if board.coordinator_date is distinct from today then
    return null;
  end if;

  counts := board.email_counts - 'ticketFiltering';
  has_mail := exists (
    select 1 from jsonb_each_text(counts) c where c.value not in ('0', '') and c.value is not null
  );
  if tg_table_name = 'board_meta' then
    typed := has_mail and counts is distinct from (old.email_counts - 'ticketFiltering');
  end if;

  select coalesce(jsonb_object_agg(a.category, a.people), '{}'::jsonb) into people
  from (
    select category, count(*) as people
    from public.assignments
    where active
      and coalesce(board.ooo_status ->> person, 'false') <> 'true'
      and not exists (
        select 1 from jsonb_array_elements(coalesce(board.planned_ooo -> person, '[]'::jsonb)) p
        where today between p ->> 'from' and p ->> 'to'
      )
    group by category
  ) a;

  insert into public.inbox_snapshots as s (log_date, slot, email_counts, staffing, counted)
  values (today::date, this_slot, counts, people, typed)
  on conflict (log_date, slot) do update set
    -- Reset midt på dagen må ikke ligne, at alle mails er løst
    email_counts = case when has_mail or not s.counted then excluded.email_counts else s.email_counts end,
    staffing     = excluded.staffing,
    counted      = s.counted or excluded.counted,
    updated_at   = now();
  return null;
exception when others then
  -- Statistik må aldrig forhindre, at boardet kan gemme
  raise warning 'inbox snapshot failed: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.take_inbox_snapshot() from public;

drop trigger if exists inbox_snapshot_meta on public.board_meta;
create trigger inbox_snapshot_meta after update on public.board_meta
  for each row when (
    new.id = 'default' and (
      old.email_counts is distinct from new.email_counts or
      old.ooo_status   is distinct from new.ooo_status or
      old.planned_ooo  is distinct from new.planned_ooo
    )
  ) execute function public.take_inbox_snapshot();

drop trigger if exists inbox_snapshot_assign on public.assignments;
create trigger inbox_snapshot_assign after update on public.assignments
  for each row when (old.active is distinct from new.active)
  execute function public.take_inbox_snapshot();

drop trigger if exists inbox_snapshot_assign_new on public.assignments;
create trigger inbox_snapshot_assign_new after insert on public.assignments
  for each row when (new.active)
  execute function public.take_inbox_snapshot();

-- [SUPABASE] Kun personer i stats_viewers kan læse. Ingen kan skrive.
alter table public.inbox_snapshots enable row level security;
revoke all on public.inbox_snapshots from anon, authenticated;
grant select on public.inbox_snapshots to authenticated;
drop policy if exists "inbox_snapshots_select" on public.inbox_snapshots;
create policy "inbox_snapshots_select" on public.inbox_snapshots
  for select to authenticated using (public.can_view_stats());

commit;

-- Kontrol: skal vise 3 rækker
select tgname as trigger_name, tgrelid::regclass as table_name
from pg_trigger
where tgname like 'inbox_snapshot%'
order by 1;
