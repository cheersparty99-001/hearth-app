-- Run only against a disposable database with 00, 02, 05 and 06 applied.
begin;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');
insert into public.chat_messages (id, user_id, role, content) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'assistant', 'Fixture'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'assistant', 'Other fixture'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'user', 'User fixture');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
declare
  own_reply uuid := '10000000-0000-4000-8000-000000000001';
  target uuid;
begin
  if public.report_ember_reply(auth.uid(), own_reply, 'other') <> 'received'
    or public.report_ember_reply(auth.uid(), own_reply, 'harmful') <> 'received'
    or public.report_ember_reply(auth.uid(), own_reply, 'other') <> 'already_reported' then
    raise exception 'Expected an accepted report and safe retry';
  end if;
  foreach target in array array['10000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid, null::uuid]
  loop
    begin
      perform public.report_ember_reply(auth.uid(), target, 'other');
      raise exception 'Invalid target accepted';
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.report_ember_reply('00000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000002', 'other');
    raise exception 'Spoofed identity accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.report_ember_reply(auth.uid(), own_reply, 'invalid');
    raise exception 'Invalid reason accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform from public.ember_reports;
    raise exception 'Reports readable by client';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ember_reports set reviewed_at = now();
    raise exception 'Review writable by client';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set local role anon;
do $$
begin
  if has_function_privilege('public.report_ember_reply(uuid,uuid,text)', 'execute') then
    raise exception 'Anonymous reporting enabled';
  end if;
end $$;
reset role;
set local role service_role;
do $$
begin
  if (select count(*) from public.ember_reports) <> 1
    or (select reason from public.ember_reports) <> 'harmful' then
    raise exception 'Duplicate or changed report';
  end if;
  update public.ember_reports set reviewed_at = now();
end $$;
reset role;
set local role authenticated;
do $$ begin
  if public.report_ember_reply(auth.uid(), '10000000-0000-4000-8000-000000000001', 'harmful') <> 'already_reported' then
    raise exception 'Reviewed report changed';
  end if;
end $$;
reset role;
delete from auth.users where id = '00000000-0000-4000-8000-000000000001';
do $$ begin
  if exists (select from public.ember_reports) then raise exception 'Report not deleted'; end if;
end $$;
rollback;
