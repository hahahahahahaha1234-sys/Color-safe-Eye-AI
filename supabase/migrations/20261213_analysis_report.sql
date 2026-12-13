-- Run in Supabase SQL editor after initial private storage and RLS setup.
alter table public.eye_records add column if not exists analysis_report jsonb;
