-- Activity notifications (Phase 2): real-time push preferences.
-- Additive and non-destructive. Defaults keep all activity notifications enabled.

alter table public.notification_preferences
  add column if not exists activity_notifications_enabled boolean not null default true,
  add column if not exists activity_task_created boolean not null default true,
  add column if not exists activity_note_created boolean not null default true,
  add column if not exists activity_task_completed boolean not null default true,
  add column if not exists activity_ai_tasks_prepared boolean not null default true;

notify pgrst, 'reload schema';
