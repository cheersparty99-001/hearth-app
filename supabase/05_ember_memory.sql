begin;

alter table public.user_memory
  add column if not exists context_after timestamptz,
  add column if not exists enabled boolean not null default true,
  add column if not exists revision integer not null default 0;

alter table public.chat_messages
  add column if not exists memory_revision integer not null default 0;

-- The transaction lock also covers accounts without a user_memory row yet.
create or replace function public.check_chat_memory_revision()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  current_revision integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('hearth:memory:' || new.user_id::text, 0));
  select revision into current_revision from public.user_memory where user_id = new.user_id;
  if new.memory_revision is distinct from coalesce(current_revision, 0) then
    raise exception 'Memory changed. Reload before sending.' using errcode = '40001';
  end if;
  if current_revision > 0 then
    new.created_at := clock_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists check_chat_memory_revision on public.chat_messages;
create trigger check_chat_memory_revision
  before insert on public.chat_messages
  for each row execute function public.check_chat_memory_revision();

-- Legacy writers can update the original summary only until the first manual change.
revoke all on public.user_memory from public, anon, authenticated;
grant select on public.user_memory to authenticated;
grant insert (user_id, summary, updated_at), update (summary, updated_at)
  on public.user_memory to authenticated;
drop policy if exists user_memory_update_own on public.user_memory;
create policy user_memory_update_own on public.user_memory
  for update using (auth.uid() = user_id and revision = 0)
  with check (auth.uid() = user_id and revision = 0);

create or replace function public.change_ember_memory(
  p_user_id uuid,
  p_revision integer,
  p_previous timestamptz,
  p_action text,
  p_summary text,
  p_reply_time timestamptz
)
returns setof public.user_memory
language plpgsql security definer set search_path = ''
as $$
declare
  current_memory public.user_memory;
  cutoff timestamptz;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('save', 'note', 'edit', 'clear', 'disable', 'enable')
    or p_revision is null or p_revision < 0
    or (p_action in ('edit', 'save', 'note') and
      (p_summary is null or length(p_summary) > 4000 or btrim(p_summary) = ''))
    or (p_action not in ('edit', 'save', 'note') and p_summary is not null)
    or (p_action = 'save') <> (p_reply_time is not null)
  then
    raise exception 'Invalid memory change' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hearth:memory:' || p_user_id::text, 0));

  if p_action = 'save' and not exists (
    select from public.chat_messages where user_id = p_user_id
      and role = 'assistant' and created_at = p_reply_time and memory_revision = p_revision
  ) then
    return;
  end if;

  -- Only an initial request can create a row. A stale retry must never recreate memory.
  if p_previous is null and p_revision = 0 then
    cutoff := clock_timestamp();
    return query insert into public.user_memory
      (user_id, summary, updated_at, context_after, enabled, revision)
      values (p_user_id, p_summary, coalesce(p_reply_time, cutoff),
        case when p_action not in ('save', 'note') then cutoff end, p_action <> 'disable',
        case when p_action in ('save', 'note') then 0 else 1 end)
      on conflict (user_id) do nothing returning *;
    return;
  end if;
  select * into current_memory from public.user_memory
    where user_id = p_user_id for update;
  if not found or current_memory.revision <> p_revision
    or current_memory.updated_at is distinct from p_previous
  then
    return;
  end if;

  if p_action = 'save' then
    if not current_memory.enabled or p_reply_time <= current_memory.updated_at then
      return;
    end if;
    return query update public.user_memory
      set summary = p_summary, updated_at = p_reply_time
      where user_id = p_user_id returning *;
    return;
  end if;

  if p_action = 'note' then
    if not current_memory.enabled then return; end if;
    p_summary := concat_ws(E'\n', nullif(current_memory.summary, ''), p_summary);
    if length(p_summary) > 4000 then
      raise exception 'Memory is full' using errcode = '22023';
    end if;
    return query update public.user_memory
      set summary = p_summary, updated_at = clock_timestamp()
      where user_id = p_user_id returning *;
    return;
  end if;

  cutoff := clock_timestamp();
  return query update public.user_memory
    set summary = p_summary, enabled = p_action <> 'disable',
        context_after = cutoff, updated_at = cutoff, revision = revision + 1
    where user_id = p_user_id returning *;
end;
$$;

revoke all on function public.change_ember_memory(uuid, integer, timestamptz, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.change_ember_memory(uuid, integer, timestamptz, text, text, timestamptz)
  to authenticated;

commit;
