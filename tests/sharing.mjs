import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const db = new PGlite();
const [p, c, d] = [1, 2, 3].map(
  (n) => "00000000-0000-4000-8000-00000000000" + n,
);
const run = (sql) => db.exec(sql);
await run(`create role anon;create role authenticated;
 create schema auth; create schema storage;
 create table auth.users(id uuid primary key);
 insert into auth.users values ('${p}'),('${c}'),('${d}');
 create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
 create table storage.buckets(id text primary key,name text,public boolean);
 create table storage.objects(bucket_id text,name text);
 alter table storage.objects enable row level security;
 create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
 grant usage on schema auth,storage to authenticated;grant select on storage.objects to authenticated;`);
for (const f of ["supabase-setup.sql", "care-sharing.sql", "care-sharing.sql"])
  await run(fs.readFileSync(f, "utf8"));
await run(`insert into public.care_clinicians(id,label) values ('${c}','Dr');
insert into public.eye_records(user_id,image_path,analysis_report) values ('${p}','${p}/a','{"member":"A"}'),('${p}','${p}/b','{"member":"B"}');
insert into storage.objects values ('eye-images','${p}/a'),('eye-images','${p}/b');
set role authenticated;`);
const as = (id) => run("set test.uid='" + id + "'");
async function count(n) {
  for (const t of ["public.eye_records", "storage.objects"]) {
    const a = (await db.query("select * from " + t)).rows.length;
    if (a !== n) throw Error(t + " actual " + a + " expected " + n);
  }
}
await as(p);
await run(`insert into public.eye_records(user_id,image_path)
  values ('${p}','${p}/test') returning *;`);
await run(`delete from public.eye_records where image_path='${p}/test';`);
await count(2);
await as(d);
try {
  await run(`insert into public.eye_records(user_id,image_path) values ('${p}','${p}/other')`);
  throw Error("Cross-account write allowed");
} catch (e) {
  if (e.code !== "42501") throw e;
}
await as(c);
await count(0);
await as(p);
await run(
  `insert into public.care_links(clinician,member,since,until_at,expires)values('${c}','A',now()-interval '1 day',now(),now()+interval '1 day') returning id,patient,clinician,member,expires`,
);
await as(c);
const link=(await db.query("select id from care_links")).rows[0].id;
const read=()=>db.query("select * from care_open($1)",[link]);
async function denied(fn) {
  try { await fn(); throw Error("Access should be denied"); }
  catch (e) { if(e.code!=="42501") throw e; }
}
await count(0);
if((await read()).rows.map(r=>r.image_path).join()!==p+"/a") throw Error("Wrong scope");
if((await db.query("select * from storage.objects")).rows.length!==1) throw Error("Photo missing");
if((await db.query("select * from care_events")).rows.length) throw Error("Log exposed");
await run("delete from public.eye_records; delete from care_links");
await as(d);
await denied(read);
await count(0);
await as(p);
await count(2);
await denied(()=>run("delete from care_events"));
await run("delete from care_links");
const events=(await db.query("select action,cardinality(record_ids) n from care_events order by occurred_at")).rows;
if(events.map(e=>e.action).join()!=="grant,read,revoke" || events[1].n!==1) throw Error("Missing events");
await as(c);
await denied(read);
await count(0);
await run("reset role");
await run(`insert into care_links(id,patient,clinician,member,since,until_at,expires)
 values('${link}','${p}','${c}','A',now()-interval '2 days',now()-interval '1 day',now()-interval '1 hour');
 set role authenticated`);
await denied(read);
await count(0);
console.log("RLS and access history checks passed");
await db.close();
