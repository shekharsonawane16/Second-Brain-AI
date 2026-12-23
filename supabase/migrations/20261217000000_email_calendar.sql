-- Email reminders and Google Calendar integration.
-- Safe to run on an existing database: adds tables/columns/triggers without touching data.

-- ── Email reminders ───────────────────────────────────────────
create table if not exists public.email_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id text not null references public.tasks(id) on delete cascade,
  deadline_date date not null,
  days_before int not null check (days_before in (7, 3, 1, 0)),
  reminder_date date not null,
  scheduled_for timestamptz not null,
  status text not null default 'pending' check (status in ('pending','sent','cancelled','failed')),
  attempts int not null default 0,
  sent_at timestamptz,
  error text,
  created_at timestamptz default now(),
  unique (task_id, deadline_date, days_before)
);
create index if not exists email_reminders_due_idx on public.email_reminders(status, scheduled_for);
create index if not exists email_reminders_user_idx on public.email_reminders(user_id);
create index if not exists email_reminders_task_idx on public.email_reminders(task_id);

alter table public.email_reminders enable row level security;

drop policy if exists "own email reminders read" on public.email_reminders;
create policy "own email reminders read" on public.email_reminders for select
  using (auth.uid() = user_id);

-- Keep pending reminders in sync whenever a task is created or its
-- deadline/status/trash/archive flags change. Completed, cancelled,
-- trashed and archived tasks lose their pending reminders.
create or replace function public.sync_email_reminders_for_task()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  tz text;
  today_local date;
  d int;
  rdate date;
  sched timestamptz;
begin
  delete from public.email_reminders
   where task_id = new.id and status = 'pending';

  if new.user_id is null then
    return new;
  end if;

  select coalesce(nullif(timezone, ''), 'Asia/Kolkata')
    into tz
    from public.profiles
   where id = new.user_id;
  tz := coalesce(tz, 'Asia/Kolkata');

  if new.deadline_date is not null
     and new.status not in ('completed', 'cancelled')
     and new.trashed_at is null
     and coalesce(new.archived, false) = false then
    today_local := (now() at time zone tz)::date;

    foreach d in array array[7, 3, 1, 0] loop
      rdate := new.deadline_date - d;
      if rdate >= today_local then
        sched := greatest(
          ((rdate::timestamp + time '09:00') at time zone tz),
          now()
        );
        insert into public.email_reminders
          (user_id, task_id, deadline_date, days_before, reminder_date, scheduled_for)
        values
          (new.user_id, new.id, new.deadline_date, d, rdate, sched)
        on conflict (task_id, deadline_date, days_before) do nothing;
      end if;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_tasks_email_reminders on public.tasks;
create trigger trg_tasks_email_reminders
  after insert or update of deadline_date, status, trashed_at, archived, user_id
  on public.tasks
  for each row execute function public.sync_email_reminders_for_task();

-- If the user changes timezone, adjust pending reminder delivery times.
create or replace function public.reschedule_email_reminders_for_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  tz text;
begin
  tz := coalesce(nullif(new.timezone, ''), 'Asia/Kolkata');
  update public.email_reminders
     set scheduled_for = greatest(
           ((reminder_date::timestamp + time '09:00') at time zone tz),
           now()
         )
   where user_id = new.id and status = 'pending';
  return new;
end;
$$;

drop trigger if exists trg_profiles_email_reminders on public.profiles;
create trigger trg_profiles_email_reminders
  after update of timezone on public.profiles
  for each row execute function public.reschedule_email_reminders_for_user();

-- ── Google Calendar integration ───────────────────────────────
alter table public.tasks add column if not exists google_event_id text;
alter table public.tasks add column if not exists google_event_synced_at timestamptz;

create table if not exists public.google_calendar_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text,
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  scope text,
  calendar_id text not null default 'primary',
  connected_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.google_calendar_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz default now()
);
create index if not exists google_oauth_states_expires_idx on public.google_calendar_oauth_states(expires_at);

-- Backfill pending reminders for tasks that already existed before this migration.
insert into public.email_reminders
  (user_id, task_id, deadline_date, days_before, reminder_date, scheduled_for)
select
  t.user_id,
  t.id,
  t.deadline_date,
  d,
  (t.deadline_date - d),
  greatest(
    (((t.deadline_date - d)::timestamp + time '09:00') at time zone coalesce(nullif(p.timezone, ''), 'Asia/Kolkata')),
    now()
  )
from public.tasks t
left join public.profiles p on p.id = t.user_id
cross join unnest(array[7, 3, 1, 0]) as d
where t.deadline_date is not null
  and t.status not in ('completed', 'cancelled')
  and t.trashed_at is null
  and coalesce(t.archived, false) = false
  and (t.deadline_date - d) >= ((now() at time zone coalesce(nullif(p.timezone, ''), 'Asia/Kolkata'))::date)
on conflict (task_id, deadline_date, days_before) do nothing;

-- Tokens are server-only: RLS is enabled with no client policies, so only
-- the service role used by the API routes can read/write these tables.
alter table public.google_calendar_connections enable row level security;
alter table public.google_calendar_oauth_states enable row level security;

drop trigger if exists trg_google_connections on public.google_calendar_connections;
create trigger trg_google_connections before update on public.google_calendar_connections
  for each row execute function public.touch_updated_at();
