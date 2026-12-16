-- ============================================================
-- Adgang til statistiksiden                          [SUPABASE]
--
-- TRIN 1 køres FØR den nye frontend lægges live.
-- TRIN 2 køres BAGEFTER, når alle har genindlæst siden. Gamle faner
--        skriver direkte i workload_log og ville ellers fejle.
--
-- I Azure erstattes filen af et API-endpoint med tjek af brugerens
-- e-mail fra Microsoft-loginet. Se src/lib/statsStorage.js.
-- ============================================================


-- ------------------------------------------------------------
-- TRIN 1
-- ------------------------------------------------------------

-- Hvem må se statistik. RLS uden policies: listen kan kun læses og
-- ændres her i SQL Editor. Læg IKKE adresserne i denne fil, for
-- repoet er offentligt:
--   insert into public.stats_viewers (email) values ('navn@firma.dk');
--   delete from public.stats_viewers where email = 'navn@firma.dk';
create table if not exists public.stats_viewers (
  email text primary key check (email = lower(email))
);
alter table public.stats_viewers enable row level security;

create or replace function public.can_view_stats()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.stats_viewers
    where email = lower(auth.jwt() ->> 'email')
  );
$$;
revoke execute on function public.can_view_stats() from public, anon;
grant  execute on function public.can_view_stats() to authenticated;

-- Dagsloggen skrives af den første, der åbner boardet om morgenen,
-- også af brugere der ikke må LÆSE loggen. Derfor en funktion.
create or replace function public.log_workload(entry jsonb)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.workload_log
    (log_date, level, email_total, email_counts,
     staff_available, staff_total, ooo_names, updated_at)
  select r.log_date, r.level, r.email_total, r.email_counts,
         r.staff_available, r.staff_total, r.ooo_names, now()
  from jsonb_populate_record(null::public.workload_log, entry) r
  on conflict (log_date) do update set
    level           = excluded.level,
    email_total     = excluded.email_total,
    email_counts    = excluded.email_counts,
    staff_available = excluded.staff_available,
    staff_total     = excluded.staff_total,
    ooo_names       = excluded.ooo_names,
    updated_at      = now();
$$;
revoke execute on function public.log_workload(jsonb) from public, anon;
grant  execute on function public.log_workload(jsonb) to authenticated;


-- ------------------------------------------------------------
-- TRIN 2
-- ------------------------------------------------------------

-- Kun personer i stats_viewers kan læse loggen. Ingen kan længere
-- skrive direkte i tabellen, kun gennem log_workload().
drop policy if exists "workload_log_select" on public.workload_log;
drop policy if exists "workload_log_insert" on public.workload_log;
drop policy if exists "workload_log_update" on public.workload_log;
create policy "workload_log_select" on public.workload_log
  for select using (public.can_view_stats());

-- Uden dette går viewet uden om reglen ovenfor
alter view public.workload_monthly set (security_invoker = true);
revoke all on public.workload_monthly from anon;
