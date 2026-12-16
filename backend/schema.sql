-- ============================================================
-- Workload Board: database til Azure (ren PostgreSQL)
--
-- Kan køres igen uden at ødelægge eksisterende data.
-- Adgang styres af API'et (Microsoft-login), ikke af databasen.
-- ============================================================

create table if not exists assignments (
  id         text        primary key,
  person     text        not null,
  category   text        not null,
  active     boolean     not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists board_meta (
  id               text        primary key default 'default',
  title            text        not null default 'Inside Sales · Aalborg',
  comments         jsonb       not null default '{}'::jsonb,
  email_counts     jsonb       not null default '{}'::jsonb,
  ooo_status       jsonb       not null default '{}'::jsonb,
  planned_ooo      jsonb       not null default '{}'::jsonb,
  workload_color   text        not null default '#ef4444',
  coordinator      text,
  coordinator_date text,
  updated_at       timestamptz not null default now()
);

insert into board_meta (id) values ('default') on conflict (id) do nothing;

-- Én række pr. arbejdsdag. level: 1 = grøn, 2 = gul, 3 = rød
create table if not exists workload_log (
  id              bigint      generated always as identity primary key,
  log_date        date        not null unique,
  level           smallint    not null check (level between 1 and 3),
  email_total     integer     not null default 0,
  email_counts    jsonb       not null default '{}'::jsonb,
  staff_available integer,
  staff_total     integer,
  ooo_names       jsonb,
  updated_at      timestamptz not null default now()
);

-- Hvis tabellerne er oprettet med en ældre version af skemaet
alter table board_meta
  add column if not exists planned_ooo jsonb not null default '{}'::jsonb;
alter table workload_log
  add column if not exists staff_available integer,
  add column if not exists staff_total     integer,
  add column if not exists ooo_names       jsonb;

-- Optællinger til bemandingsforslaget. Mails og ANTAL personer pr. indbakke,
-- uden navne, gemt to gange om dagen af databasen selv:
--   morning = det, boardet viser kl. 10:30  (optællingen før kl. 9)
--   midday  = det, boardet viser kl. 14:00  (optællingen før 12:15)
create table if not exists inbox_snapshots (
  log_date     date        not null,
  slot         text        not null check (slot in ('morning', 'midday')),
  email_counts jsonb       not null,
  staffing     jsonb       not null,               -- fx {"Europe": 2}
  counted      boolean     not null default false, -- er der tastet mails?
  updated_at   timestamptz not null default now(),
  primary key (log_date, slot)
);

create or replace function take_inbox_snapshot()
returns trigger
language plpgsql
as $$
declare
  local_now timestamp := now() at time zone 'Europe/Copenhagen';
  today     text      := to_char(local_now, 'YYYY-MM-DD');
  this_slot text;
  board     board_meta;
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
  perform pg_advisory_xact_lock(hashtext('inbox_snapshots'));

  -- Indtil morgenens nulstilling er færdig, viser boardet stadig gårsdagen.
  -- Det udelukker også weekender, hvor boardet ikke skifter dato.
  select * into board from board_meta where id = 'default';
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
    from assignments
    where active
      and coalesce(board.ooo_status ->> person, 'false') <> 'true'
      and not exists (
        select 1 from jsonb_array_elements(coalesce(board.planned_ooo -> person, '[]'::jsonb)) p
        where today between p ->> 'from' and p ->> 'to'
      )
    group by category
  ) a;

  insert into inbox_snapshots as s (log_date, slot, email_counts, staffing, counted)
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

-- Deferred: køres ved commit, når hele ændringen er på plads. Ellers kunne
-- nulstillingen og en samtidig indtastning låse hinanden.
drop trigger if exists inbox_snapshot_meta on board_meta;
create constraint trigger inbox_snapshot_meta after update on board_meta
  deferrable initially deferred for each row when (
    old.email_counts is distinct from new.email_counts or
    old.ooo_status   is distinct from new.ooo_status or
    old.planned_ooo  is distinct from new.planned_ooo
  ) execute function take_inbox_snapshot();

drop trigger if exists inbox_snapshot_assign on assignments;
create constraint trigger inbox_snapshot_assign after update on assignments
  deferrable initially deferred for each row when (old.active is distinct from new.active)
  execute function take_inbox_snapshot();

drop trigger if exists inbox_snapshot_assign_new on assignments;
create constraint trigger inbox_snapshot_assign_new after insert on assignments
  deferrable initially deferred for each row when (new.active)
  execute function take_inbox_snapshot();
