-- Run after supabase-setup.sql. Only an administrator may provision clinicians.
begin;
create table if not exists public.care_clinicians (
  id uuid primary key references auth.users on delete cascade,
  label text not null,
  code uuid unique not null default gen_random_uuid()
);
create table if not exists public.care_links (
  id uuid primary key default gen_random_uuid(),
  patient uuid not null default auth.uid() references auth.users on delete cascade,
  clinician uuid not null references public.care_clinicians on delete cascade,
  member text not null check (length(member) between 1 and 32),
  since timestamptz not null,
  until_at timestamptz not null,
  expires timestamptz not null,
  check (patient <> clinician and since <= until_at and until_at <= expires)
);
create index if not exists care_lookup on public.care_links(clinician,patient,member);
alter table public.care_clinicians enable row level security;
alter table public.care_links enable row level security;
revoke all on public.care_clinicians, public.care_links from public, anon, authenticated;
grant select on public.care_clinicians to authenticated;
grant select, insert, delete on public.care_links to authenticated;

drop policy if exists clinician_self on public.care_clinicians;
create policy clinician_self on public.care_clinicians for select to authenticated using (id=auth.uid());
drop policy if exists visible_links on public.care_links;
create policy visible_links on public.care_links for select to authenticated
using (patient=auth.uid() or (clinician=auth.uid() and expires>now()));
drop policy if exists consent on public.care_links;
create policy consent on public.care_links for insert to authenticated
with check (patient=auth.uid() and expires>now() and expires<=now()+interval '31 days');
drop policy if exists revoke_link on public.care_links;
create policy revoke_link on public.care_links for delete to authenticated using (patient=auth.uid());

create or replace function public.care_lookup_code(token uuid)
returns table (id uuid, label text) language sql stable security definer set search_path=''
as $$ select c.id,c.label from public.care_clinicians c where c.code=token and auth.uid() is not null $$;
revoke all on function public.care_lookup_code(uuid) from public,anon;
grant execute on function public.care_lookup_code(uuid) to authenticated;

-- Match the owner, person and time window. Never grant writes to a clinician.
drop policy if exists care_read on public.eye_records;
create policy care_read on public.eye_records for select to authenticated using (
  exists (select 1 from public.care_links l where l.patient=eye_records.user_id
    and l.clinician=auth.uid() and l.expires>now()
    and l.member=coalesce(eye_records.analysis_report->>'member','我自己')
    and eye_records.created_at between l.since and l.until_at)
);
drop policy if exists care_photo on storage.objects;
create policy care_photo on storage.objects for select to authenticated using (
  bucket_id='eye-images' and exists (
    select 1 from public.eye_records r where r.image_path=objects.name
      and r.user_id::text=split_part(objects.name,'/',1)
      and r.user_id<>auth.uid()
  )
);
commit;
