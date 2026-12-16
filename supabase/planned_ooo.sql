-- ============================================================
-- Planlagt fravær. Køres FØR den nye frontend lægges live.
-- Kan køres igen uden at ændre eksisterende data.   [PORTABEL]
--
-- Indhold: { "Claus": [{ "from": "2026-12-22", "to": "2027-01-02" }] }
-- Kun datoer, aldrig årsagen til fraværet.
-- ============================================================
alter table public.board_meta
  add column if not exists planned_ooo jsonb not null default '{}'::jsonb;
