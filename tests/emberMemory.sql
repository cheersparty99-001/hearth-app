-- Disposable database only. Apply 00, 02 and 05 before this script.
begin;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');

insert into public.user_memory (user_id, summary, updated_at)
values ('00000000-0000-4000-8000-000000000001', 'old', '2025-01-01T00:00:00Z');
insert into public.chat_messages (user_id, role, content, created_at) values
  ('00000000-0000-4000-8000-000000000001', 'assistant', 'old reply', '2025-01-01T00:00:01Z'),
  ('00000000-0000-4000-8000-000000000002', 'assistant', 'different account', '2025-01-01T00:00:02Z');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
declare
  owner_id uuid := auth.uid();
  other_id uuid := '00000000-0000-4000-8000-000000000002';
  m public.user_memory;
  previous_time timestamptz;
  reply_time timestamptz;
begin
  if owner_id is null then raise exception 'Fixture missing auth.uid()'; end if;
  begin
    perform public.change_ember_memory(other_id, 0, null, 'clear', null, null);
    raise exception 'Cross-account change permitted';
  exception when insufficient_privilege then null;
  end;
  if exists (select from public.change_ember_memory(owner_id, 0, '2025-01-01T00:00:00Z',
    'save', 'wrong reply', '2025-01-01T00:00:02Z')) then
    raise exception 'Accepted another account’s reply';
  end if;
  select * into strict m from public.change_ember_memory(owner_id, 0, '2025-01-01T00:00:00Z',
    'save', 'updated', '2025-01-01T00:00:01Z');
  if m.revision <> 0 or m.context_after is not null or not m.enabled then
    raise exception 'Legacy summary failed';
  end if;
  previous_time := m.updated_at;
  select * into strict m from public.change_ember_memory(owner_id, 0, previous_time, 'clear', null, null);
  if m.revision <> 1 or m.summary is not null or m.context_after is distinct from m.updated_at then
    raise exception 'Clear failed';
  end if;
  if exists (select from public.change_ember_memory(owner_id, 0, previous_time,
    'save', 'stale', '2025-01-01T00:00:01Z')) then
    raise exception 'Stale summary restored';
  end if;
  if exists (select from public.change_ember_memory(owner_id, 1, m.updated_at,
    'save', 'old', '2025-01-01T00:00:01Z')) then
    raise exception 'Old reply restored';
  end if;
  begin
    insert into public.chat_messages (user_id, role, content)
      values (owner_id, 'user', 'legacy message');
    raise exception 'Old client inserted a message after clear';
  exception when serialization_failure then null;
  end;
  begin
    insert into public.chat_messages (user_id, role, content, memory_revision)
      values (owner_id, 'assistant', 'stale reply', 0);
    raise exception 'Stale reply inserted after clear';
  exception when serialization_failure then null;
  end;
  insert into public.chat_messages (user_id, role, content, memory_revision)
    values (owner_id, 'user', 'new user turn', m.revision);
  update public.user_memory set summary = 'legacy write' where user_id = owner_id;
  if found then raise exception 'Old client updated reset memory'; end if;
  begin
    update public.user_memory set revision = 0 where user_id = owner_id;
    raise exception 'Revision could be reset directly';
  exception when insufficient_privilege then null;
  end;
  select * into strict m from public.change_ember_memory(owner_id, 1, m.updated_at, 'edit', 'edited', null);
  if m.revision <> 2 or m.summary <> 'edited' then raise exception 'Edit failed'; end if;
  select * into strict m from public.change_ember_memory(owner_id, 2, m.updated_at, 'disable', null, null);
  if m.revision <> 3 or m.enabled or m.summary is not null then raise exception 'Disable failed'; end if;
  insert into public.chat_messages (user_id, role, content, memory_revision)
    values (owner_id, 'assistant', 'new reply', m.revision) returning created_at into reply_time;
  if exists (select from public.change_ember_memory(owner_id, 3, m.updated_at,
      'save', 'disabled', reply_time)) then raise exception 'Disabled memory accepted save'; end if;
  select * into strict m from public.change_ember_memory(owner_id, 3, m.updated_at, 'enable', null, null);
  if m.revision <> 4 or not m.enabled then raise exception 'Enable failed'; end if;
  insert into public.chat_messages (user_id, role, content, memory_revision)
    values (owner_id, 'assistant', 'current reply', m.revision) returning created_at into reply_time;
  select * into strict m from public.change_ember_memory(owner_id, 4, m.updated_at, 'save', 'fresh', reply_time);
  if m.revision <> 4 or m.summary <> 'fresh' or m.context_after >= m.updated_at then
    raise exception 'Fresh automatic save failed';
  end if;
  previous_time := m.updated_at;
  select * into strict m from public.change_ember_memory(owner_id, 4, previous_time, 'note', 'user note', null);
  if m.summary <> E'fresh\nuser note' or m.revision <> 4 then
    raise exception 'A closing note lost previous memory';
  end if;
  if exists (select from public.change_ember_memory(owner_id, 4, previous_time, 'note', 'duplicate', null)) then
    raise exception 'Duplicate closing note';
  end if;
end;
$$;

set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
do $$
declare
  m public.user_memory;
begin
  if exists (select from public.user_memory) then raise exception 'Memory leaked across accounts'; end if;
  insert into public.chat_messages (user_id, role, content)
    values (auth.uid(), 'user', 'legacy message before manual change');
  select * into strict m from public.change_ember_memory(auth.uid(), 0, null, 'disable', null, null);
  begin
    insert into public.chat_messages (user_id, role, content, memory_revision)
      values (auth.uid(), 'assistant', 'stale first reply', 0);
    raise exception 'First manual change allowed a stale reply';
  exception when serialization_failure then null;
  end;
  if m.revision <> 1 or m.enabled then raise exception 'First manual change failed'; end if;
  if exists (select from public.change_ember_memory(auth.uid(), 0, null, 'clear', null, null)) then
    raise exception 'First write retry overrode a change';
  end if;
end;
$$;
rollback;
