-- Notification reliability (Phase 1: Android Web Push).
-- Additive and non-destructive: adds columns, policies, and a hardened RPC.
-- Existing notification_logs rows remain valid and default to status = 'sent'.

-- ── notification_logs delivery state ───────────────────────────────────────
alter table public.notification_logs
  add column if not exists status text not null default 'sent',
  add column if not exists attempts integer not null default 0,
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'notification_logs_status_check'
      and conrelid = 'public.notification_logs'::regclass
  ) then
    alter table public.notification_logs
      add constraint notification_logs_status_check
      check (status in ('pending', 'sent', 'failed', 'skipped'));
  end if;
end $$;

-- ── push subscription rotation capability ──────────────────────────────────
alter table public.push_subscriptions
  add column if not exists rotate_token_hash text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'push_subscriptions_rotate_token_hash_check'
      and conrelid = 'public.push_subscriptions'::regclass
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_rotate_token_hash_check
      check (rotate_token_hash is null or rotate_token_hash ~ '^[0-9a-f]{64}$');
  end if;
end $$;

-- ── RLS: owner reads; push registration only through the hardened RPC ───────
drop policy if exists "own push subs" on public.push_subscriptions;
drop policy if exists "own push subs read" on public.push_subscriptions;
create policy "own push subs read" on public.push_subscriptions
  for select using (auth.uid() = user_id);

drop policy if exists "own push subs delete" on public.push_subscriptions;
create policy "own push subs delete" on public.push_subscriptions
  for delete using (auth.uid() = user_id);

revoke all on table public.push_subscriptions from anon, authenticated;
grant select, delete on table public.push_subscriptions to authenticated;

drop policy if exists "own notif logs" on public.notification_logs;
drop policy if exists "own notif logs read" on public.notification_logs;
create policy "own notif logs read" on public.notification_logs
  for select using (auth.uid() = user_id);

revoke all on table public.notification_logs from anon, authenticated;
grant select on table public.notification_logs to authenticated;

-- ── Secure registration RPC ────────────────────────────────────────────────
-- Ownership is always auth.uid(); callers cannot supply a user_id.
-- Inputs are validated before touching the table. Only authenticated may call.
create or replace function public.register_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null,
  p_rotate_token_hash text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_endpoint text := btrim(coalesce(p_endpoint, ''));
  v_p256dh text := btrim(coalesce(p_p256dh, ''));
  v_auth text := btrim(coalesce(p_auth, ''));
  v_user_agent text := left(nullif(btrim(coalesce(p_user_agent, '')), ''), 512);
  v_token_hash text := nullif(lower(btrim(coalesce(p_rotate_token_hash, ''))), '');
  v_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_endpoint) < 12
     or char_length(v_endpoint) > 2048
     or v_endpoint !~ '^https://[^[:space:]]+$' then
    raise exception 'Invalid push endpoint.' using errcode = '22023';
  end if;

  if char_length(v_p256dh) < 20
     or char_length(v_p256dh) > 512
     or v_p256dh !~ '^[A-Za-z0-9_+/=-]+$' then
    raise exception 'Invalid p256dh key.' using errcode = '22023';
  end if;

  if char_length(v_auth) < 12
     or char_length(v_auth) > 256
     or v_auth !~ '^[A-Za-z0-9_+/=-]+$' then
    raise exception 'Invalid auth secret.' using errcode = '22023';
  end if;

  if v_token_hash is not null and v_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rotation token hash.' using errcode = '22023';
  end if;

  insert into public.push_subscriptions
    (user_id, endpoint, p256dh, auth, user_agent, rotate_token_hash, last_seen)
  values
    (v_user_id, v_endpoint, v_p256dh, v_auth, v_user_agent, v_token_hash, now())
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        rotate_token_hash = excluded.rotate_token_hash,
        last_seen = now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.register_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text, text) to authenticated;

-- ── Harden existing SECURITY DEFINER trigger functions ─────────────────────
alter function public.handle_new_user() set search_path = public, pg_temp;
revoke all on function public.handle_new_user() from public, anon, authenticated;

alter function public.sync_email_reminders_for_task() set search_path = public, pg_temp;
revoke all on function public.sync_email_reminders_for_task() from public, anon, authenticated;

alter function public.reschedule_email_reminders_for_user() set search_path = public, pg_temp;
revoke all on function public.reschedule_email_reminders_for_user() from public, anon, authenticated;

notify pgrst, 'reload schema';
