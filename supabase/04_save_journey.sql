begin;

-- Existing insights have no submission identifier and retain their history.
alter table public.insights add column submission_id text;
alter table public.insights add constraint insights_submission_unique unique (user_id, submission_id);
alter table public.crossroads_answers add column submission_id text;
alter table public.crossroads_answers add constraint answers_submission_unique
  unique (user_id, submission_id, question_id);

create function public.save_journey(
  p_user_id uuid,
  p_submission_id text,
  p_choices text,
  p_title text,
  p_body text,
  p_strengths jsonb,
  p_growth text
)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  stored_choices text;
begin
  if owner_id is null or owner_id is distinct from p_user_id then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_submission_id is null or p_submission_id !~ '^[a-z0-9-]{1,80}$'
    or p_choices is null or p_choices !~ '^[a-d]{15}$'
    or p_title is null or length(btrim(p_title)) not between 1 and 128
    or p_body is null or length(btrim(p_body)) not between 1 and 2000
    or p_growth is null or length(btrim(p_growth)) not between 1 and 1000
    or jsonb_typeof(p_strengths) is distinct from 'array'
  then
    raise exception 'Invalid journey' using errcode = '22023';
  end if;
  if jsonb_array_length(p_strengths) <> 2 or exists (
    select 1 from jsonb_array_elements(p_strengths) as item
    where jsonb_typeof(item) <> 'string' or length(btrim(item #>> '{}')) not between 1 and 128
  ) then
    raise exception 'Invalid strengths' using errcode = '22023';
  end if;

  -- The unique constraint serializes concurrent retries for this account.
  insert into public.insights (
    user_id, submission_id, pattern_title, pattern_body, strengths, growth,
    stress_score, anxiety_score, depression_score, sleep_score
  ) values (
    owner_id, p_submission_id, p_title, p_body, p_strengths, p_growth,
    length(p_choices) - length(replace(p_choices, 'a', '')),
    length(p_choices) - length(replace(p_choices, 'b', '')),
    length(p_choices) - length(replace(p_choices, 'c', '')),
    length(p_choices) - length(replace(p_choices, 'd', ''))
  ) on conflict (user_id, submission_id) do nothing;

  if not found then
    select string_agg(choice, '' order by question_id) into stored_choices
    from public.crossroads_answers
    where user_id = owner_id and submission_id = p_submission_id;
    if stored_choices is distinct from p_choices then
      raise exception 'Submission already used for different answers' using errcode = '22023';
    end if;
    return;
  end if;

  insert into public.crossroads_answers (user_id, submission_id, question_id, choice)
  select owner_id, p_submission_id, n, substr(p_choices, n, 1)
  from generate_series(1, 15) as n;
end;
$$;

revoke all on function public.save_journey(uuid, text, text, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.save_journey(uuid, text, text, text, text, jsonb, text)
  to authenticated;

commit;
