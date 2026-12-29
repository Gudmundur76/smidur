-- Temporary: made-up data of the same size and shape as the real data.
insert into users ("openId", name, email) select 'u' || g, 'Notandi ' || g, 'u' || g || '@example.com' from generate_series(1, 650) g;
insert into projects ("ownerOpenId", "idempotencyKey", name, prompt) select 'u1', 'k' || g, 'Verkefni ' || g, 'Leikur' from generate_series(1, 72) g;
insert into project_versions ("projectId", "ownerOpenId", version, prompt, suggestion, "appType", spec, kind, files, bundle, css)
  select 1 + g % 72, 'u1', g, 'p', '', 'generic', '{"a": 1.50, "b": [null, true]}', 'code',
    jsonb_build_array(jsonb_build_object('path', 'a.ts', 'content', repeat(md5(g::text) || E' æöþ "x" \\ \n', case when g % 22 = 0 then 12000 else 2500 end))),
    repeat(md5(g::text) || E' b ''q''\n', case when g % 22 = 0 then 12000 else 3000 end), '' from generate_series(1, 268) g;
insert into credits_ledger ("ownerOpenId", amount, reason, "idempotencyKey") select 'u' || (1 + g % 650), 100, 'gjof', 'g' || g from generate_series(1, 5000) g;
insert into project_daily_views ("projectId", day, views) select 1 + g % 72, date '2026-01-01' + g / 72, g from generate_series(1, 5000) g;
insert into audit_events ("actorOpenId", "eventType", "entityType", "entityId") select 'u1', 'x', 'project', g::text from generate_series(1, 3000) g;
select pg_size_pretty(sum(octet_length(files::text) + octet_length(bundle))) as versions, max(octet_length(files::text) + octet_length(bundle)) as largest from project_versions;
update projects p set "publicSlug" = 'leikur-' || p.id, "publishedAt" = now(), "currentVersion" = v.version, "publishedVersion" = v.version from (select "projectId", max(version) as version from project_versions group by 1) v where v."projectId" = p.id;
create role anonymous nologin; create role authenticated nologin; create role authenticator login noinherit password 'test'; grant anonymous, authenticated to authenticator;
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
grant select on all sequences in schema public to authenticated;
create view id_counters as select replace(sequencename, '_id_seq', '') as name, last_value as last from pg_sequences where schemaname = 'public' and last_value is not null;
grant select on id_counters to authenticated;
