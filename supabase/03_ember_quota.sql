begin;

create table public.ember_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  usage_day date not null,
  daily_count integer not null default 0,
  recent timestamptz[] not null default '{}'
);

alter table public.ember_quota enable row level security;
revoke all on public.ember_quota from public, anon, authenticated;
grant select, insert, update on public.ember_quota to service_role;

-- Count accepted attempts across all three operations, including upstream failures.
create function public.consume_ember_quota(p_user_id uuid)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  usage public.ember_quota%rowtype;
  checked_at timestamptz;
  today date;
begin
  insert into public.ember_quota (user_id, usage_day)
    values (p_user_id, (now() at time zone 'UTC')::date)
    on conflict (user_id) do nothing;

  -- Serialize checks even across different function instances.
  select * into strict usage from public.ember_quota
    where user_id = p_user_id for update;
  checked_at := clock_timestamp();
  today := (checked_at at time zone 'UTC')::date;
  if usage.usage_day <> today then
    usage.daily_count := 0;
  end if;
  usage.recent := array(
    select stamp from unnest(usage.recent) as stamp
    where stamp > checked_at - interval '60 seconds'
  );
  if usage.daily_count >= 100 or cardinality(usage.recent) >= 10 then
    return false;
  end if;

  update public.ember_quota set
    usage_day = today,
    daily_count = usage.daily_count + 1,
    recent = array_append(usage.recent, checked_at)
    where user_id = p_user_id;
  return true;
end;
$$;

revoke all on function public.consume_ember_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_ember_quota(uuid) to service_role;
commit;
