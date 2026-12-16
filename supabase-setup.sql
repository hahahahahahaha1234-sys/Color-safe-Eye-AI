-- ColorSafe EYE-AI: 帳號私人影像紀錄
-- 在 Supabase SQL Editor 執行。RLS 不可關閉。

create table if not exists public.eye_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  source_name text,
  quality text,
  calibration text,
  device text,
  capture_conditions text,
  algorithm_version text,
  image_path text not null
);

alter table public.eye_records enable row level security;

drop policy if exists "Users can read their own eye records" on public.eye_records;
create policy "Users can read their own eye records"
on public.eye_records for select to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users can insert their own eye records" on public.eye_records;
create policy "Users can insert their own eye records"
on public.eye_records for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own eye records" on public.eye_records;
create policy "Users can delete their own eye records"
on public.eye_records for delete to authenticated
using (auth.uid() = user_id);

-- 另請在 Supabase Dashboard > Storage 建立 eye-images bucket，並設為 Private。
drop policy if exists "Users read own eye images" on storage.objects;
create policy "Users read own eye images" on storage.objects
for select to authenticated
using (bucket_id = 'eye-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users upload own eye images" on storage.objects;
create policy "Users upload own eye images" on storage.objects
for insert to authenticated
with check (bucket_id = 'eye-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users delete own eye images" on storage.objects;
create policy "Users delete own eye images" on storage.objects
for delete to authenticated
using (bucket_id = 'eye-images' and (storage.foldername(name))[1] = auth.uid()::text);

ALTER TABLE public.eye_records ADD COLUMN IF NOT EXISTS analysis_report jsonb;
INSERT INTO storage.buckets (id, name, public) VALUES ('eye-images', 'eye-images', false) ON CONFLICT (id) DO UPDATE SET public = false;

-- Table privileges are required in addition to the per-record policies above.
grant select, insert, delete on table public.eye_records to authenticated;
