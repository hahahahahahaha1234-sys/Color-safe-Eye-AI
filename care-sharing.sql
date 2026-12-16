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
grant select, delete on public.care_links to authenticated;
grant insert(patient,clinician,member,since,until_at,expires) on public.care_links to authenticated;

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

-- The diary owner can read events, but cannot edit them or erase them by revoking a link.
create table if not exists public.care_events (
  id uuid primary key default gen_random_uuid(),
  patient uuid not null references auth.users on delete cascade,
  link_id uuid not null,
  clinician uuid not null,
  label text not null,
  member text not null,
  action text not null check(action in ('grant','read','revoke')),
  occurred_at timestamptz not null default clock_timestamp(),
  record_ids uuid[] not null default '{}'
);
create index if not exists care_event_history on public.care_events(patient,member,occurred_at desc);
create index if not exists care_event_link on public.care_events(link_id,occurred_at desc);
alter table public.care_events enable row level security;
revoke all on public.care_events from public,anon,authenticated;
grant select on public.care_events to authenticated;
drop policy if exists owner_events on public.care_events;
create policy owner_events on public.care_events for select to authenticated using(patient=auth.uid());

create or replace function public.care_link_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare l public.care_links;
begin
  if tg_op='INSERT' then l:=new; else l:=old; end if;
  if exists(select 1 from auth.users where id=l.patient) then
    insert into public.care_events(patient,link_id,clinician,label,member,action)
    values(l.patient,l.id,l.clinician,coalesce((select label from public.care_clinicians where id=l.clinician),'醫療帳號'),
      l.member,case when tg_op='INSERT' then 'grant' else 'revoke' end);
  end if;
  return null;
end $$;
revoke all on function public.care_link_event() from public,anon,authenticated;
drop trigger if exists care_link_changes on public.care_links;
create trigger care_link_changes after insert or delete on public.care_links
for each row execute function public.care_link_event();

-- No direct clinician SELECT. Only return the exact rows logged by this operation.
drop policy if exists care_read on public.eye_records;
create or replace function public.care_open(link_key uuid)
returns setof public.eye_records language plpgsql security definer set search_path='' as $$
declare l public.care_links; ids uuid[];
begin
  select * into l from public.care_links
    where id=link_key and clinician=auth.uid() and expires>clock_timestamp() for share;
  if not found then raise exception 'Invalid or expired link' using errcode='42501'; end if;
  select coalesce(array_agg(r.id),'{}') into ids from public.eye_records r
    where r.user_id=l.patient and coalesce(r.analysis_report->>'member','我自己')=l.member
      and r.created_at between l.since and l.until_at;
  insert into public.care_events(patient,link_id,clinician,label,member,action,record_ids)
    select l.patient,l.id,l.clinician,c.label,l.member,'read',ids
    from public.care_clinicians c where c.id=l.clinician;
  if not found then raise exception 'Unknown clinician'; end if;
  return query select r.* from public.eye_records r where r.id=any(ids)
    and r.user_id=l.patient and coalesce(r.analysis_report->>'member','我自己')=l.member
    and r.created_at between l.since and l.until_at order by r.created_at desc;
end $$;
revoke all on function public.care_open(uuid) from public,anon;
grant execute on function public.care_open(uuid) to authenticated;

-- Only allow photo requests for a recently logged, still active view.
create or replace function public.care_can_fetch(object_path text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.care_links l
    join public.care_events e on e.link_id=l.id and e.clinician=l.clinician and e.patient=l.patient
    join public.eye_records r on r.user_id=l.patient and r.id=any(e.record_ids)
    where l.clinician=auth.uid() and l.expires>now() and e.action='read'
      and e.occurred_at>now()-interval '60 seconds'
      and r.image_path=object_path and r.user_id::text=split_part(object_path,'/',1)
      and coalesce(r.analysis_report->>'member','我自己')=l.member
      and r.created_at between l.since and l.until_at
  )
$$;
revoke all on function public.care_can_fetch(text) from public,anon;
grant execute on function public.care_can_fetch(text) to authenticated;
drop policy if exists care_photo on storage.objects;
create policy care_photo on storage.objects for select to authenticated using (
  bucket_id='eye-images' and public.care_can_fetch(name)
);
commit;
