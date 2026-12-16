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
