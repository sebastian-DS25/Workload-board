-- ============================================================
-- Kræv login for at læse og ændre boardet            [SUPABASE]
--
-- Før kunne alle med den offentlige anon-nøgle læse og ændre
-- assignments og board_meta uden om login-skærmen.
-- Ændrer ingen data og kan køres igen. Bruges ikke i Azure.
-- ============================================================

-- Alt eller intet: fejler noget, beholdes de gamle regler
begin;

alter table public.assignments enable row level security;
alter table public.board_meta  enable row level security;

-- Fjern ALLE nuværende regler, også dem med andre navne end i
-- schema.sql. Én glemt åben regel er nok til at holde døren åben.
do $$
declare
  rule record;
begin
  for rule in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('assignments', 'board_meta')
  loop
    execute format('drop policy %I on public.%I', rule.policyname, rule.tablename);
  end loop;
end $$;

create policy "assignments_select" on public.assignments for select to authenticated using (true);
create policy "assignments_insert" on public.assignments for insert to authenticated with check (true);
create policy "assignments_update" on public.assignments for update to authenticated using (true) with check (true);

create policy "board_meta_select" on public.board_meta for select to authenticated using (true);
create policy "board_meta_insert" on public.board_meta for insert to authenticated with check (true);
create policy "board_meta_update" on public.board_meta for update to authenticated using (true) with check (true);

-- Ekstra lås: uden login er der slet ingen adgang til tabellerne
revoke all on public.assignments, public.board_meta from anon;
grant select, insert, update on public.assignments, public.board_meta to authenticated;

commit;

-- Kontrol: skal vise 6 rækker, alle med {authenticated}
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename in ('assignments', 'board_meta')
order by tablename, cmd;
