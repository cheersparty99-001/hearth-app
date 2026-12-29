begin;

create table if not exists public.ember_reports (
  message_id uuid primary key references public.chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('harmful', 'other')),
  reported_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.ember_reports enable row level security;
revoke all on public.ember_reports from public, anon, authenticated, service_role;
grant select, update (reviewed_at) on public.ember_reports to service_role;

create or replace function public.report_ember_reply(p_user_id uuid, p_message_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Report not allowed' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('harmful', 'other') then
    raise exception 'Invalid report reason' using errcode = '22023';
  end if;
  perform from public.chat_messages
    where id = p_message_id and user_id = p_user_id and role = 'assistant'
    for share;
  if not found then
    raise exception 'Report not allowed' using errcode = '42501';
  end if;
  insert into public.ember_reports (message_id, user_id, reason)
    values (p_message_id, p_user_id, p_reason)
    on conflict (message_id) do update set reason = excluded.reason
    where ember_reports.reviewed_at is null
      and ember_reports.reason = 'other' and excluded.reason = 'harmful';
  return case when found then 'received' else 'already_reported' end;
end;
$$;
revoke all on function public.report_ember_reply(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.report_ember_reply(uuid, uuid, text) to authenticated;
commit;
