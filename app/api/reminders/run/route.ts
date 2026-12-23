import { NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/server-auth";
import { isEmailConfigured, sendReminderEmail } from "@/lib/email";
import { daysRemaining, todayString } from "@/lib/priority";
import {
  isOverdueReminderAllowed,
  isReminderDayAllowed,
  isStaleReminder,
  overdueReminderDedupeKey,
  reminderDedupeKey,
  type ReminderPreferences
} from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RUN_BUDGET_MS = 45_000;
const CONCURRENCY = 5;

type ReminderRow = {
  id: string;
  user_id: string;
  task_id: string;
  deadline_date: string;
  days_before: number;
  reminder_date: string;
  scheduled_for: string;
  status: string;
  attempts: number;
};

type TaskRow = {
  id: string;
  user_id: string;
  title: string;
  deadline_date: string | null;
  deadline_time: string | null;
  status: string;
  archived: boolean | null;
  trashed_at: string | null;
};

type OverdueTaskRow = {
  id: string;
  user_id: string;
  title: string;
  deadline_date: string | null;
  deadline_time: string | null;
  status: string;
  archived: boolean | null;
  trashed_at: string | null;
};

type ProfileRow = {
  id: string;
  email: string | null;
  display_name: string | null;
  timezone: string | null;
};

type PreferenceRow = ReminderPreferences & { user_id: string };

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = req.headers.get("x-cron-secret") || req.nextUrl.searchParams.get("secret");
  const auth = req.headers.get("authorization");
  return provided === secret || auth === `Bearer ${secret}`;
}

function isMissingRelationError(error: { code?: string } | null | undefined): boolean {
  return ["42P01", "PGRST205", "42703", "PGRST204"].includes(error?.code || "");
}

function eligible(task: TaskRow | undefined, reminder: ReminderRow): boolean {
  if (!task) return false;
  if (task.user_id !== reminder.user_id) return false;
  if (task.deadline_date !== reminder.deadline_date) return false;
  if (task.status === "completed" || task.status === "cancelled") return false;
  if (task.archived) return false;
  if (task.trashed_at) return false;
  return true;
}

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (!items.length) return;
  let nextIndex = 0;
  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        await worker(items[index]);
      }
    })
  );
}

async function run(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Reminder run unavailable: missing admin client");
    return NextResponse.json(
      { ok: false, error: "Reminder service isn't available right now." },
      { status: 500 }
    );
  }
  const db = admin;
  if (!isEmailConfigured()) {
    console.warn("Reminder run unavailable: missing email configuration");
    return NextResponse.json(
      { ok: false, error: "Reminder service isn't available right now." },
      { status: 500 }
    );
  }

  try {
    const nowIso = new Date().toISOString();
    const runDeadlineMs = Date.now() + RUN_BUDGET_MS;

    const { data: reminderRows, error: remErr } = await admin
      .from("email_reminders")
      .select("id, user_id, task_id, deadline_date, days_before, reminder_date, scheduled_for, status, attempts")
      .eq("status", "pending")
      .lte("scheduled_for", nowIso)
      .order("scheduled_for", { ascending: true })
      .limit(50);

    if (remErr) {
      console.warn("Reminder run load failed", remErr);
      return NextResponse.json(
        { ok: false, error: "Reminder service isn't available right now." },
        { status: isMissingRelationError(remErr) ? 503 : 500 }
      );
    }

    const reminders = (reminderRows || []) as ReminderRow[];

    const { data: prefRows, error: prefErr } = await admin
      .from("notification_preferences")
      .select("user_id, enabled, days_before, overdue_alerts");

    if (prefErr) {
      return NextResponse.json(
        {
          ok: false,
          error: isMissingRelationError(prefErr)
            ? "Run the TaskFlow schema before running reminders."
            : prefErr.message
        },
        { status: isMissingRelationError(prefErr) ? 503 : 500 }
      );
    }

    const prefByUser = new Map<string, PreferenceRow>();
    for (const row of (prefRows || []) as PreferenceRow[]) prefByUser.set(row.user_id, row);

    const pendingUserIds = [...new Set(reminders.map((r) => r.user_id))];
    const enabledOverdueUserIds = [...new Set(
      ((prefRows || []) as PreferenceRow[])
        .filter((p) => isOverdueReminderAllowed(p))
        .map((p) => p.user_id)
    )];
    const profileIds = [...new Set([...pendingUserIds, ...enabledOverdueUserIds])];

    let profileRows: ProfileRow[] = [];
    if (profileIds.length) {
      const { data, error } = await admin
        .from("profiles")
        .select("id, email, display_name, timezone")
        .in("id", profileIds);
      if (error) {
        console.warn("Reminder run supporting data load failed", error);
        return NextResponse.json(
          { ok: false, error: "Reminder service isn't available right now." },
          { status: isMissingRelationError(error) ? 503 : 500 }
        );
      }
      profileRows = (data || []) as ProfileRow[];
    }

    const profileById = new Map<string, ProfileRow>();
    for (const p of profileRows) profileById.set(p.id, p);

    const taskIds = [...new Set(reminders.map((r) => r.task_id))];
    let taskRows: TaskRow[] = [];
    if (taskIds.length) {
      const { data, error } = await admin
        .from("tasks")
        .select("id, user_id, title, deadline_date, deadline_time, status, archived, trashed_at")
        .in("id", taskIds);
      if (error) {
        console.warn("Reminder run supporting data load failed", error);
        return NextResponse.json(
          { ok: false, error: "Reminder service isn't available right now." },
          { status: isMissingRelationError(error) ? 503 : 500 }
        );
      }
      taskRows = (data || []) as TaskRow[];
    }

    const taskById = new Map<string, TaskRow>();
    for (const t of taskRows) taskById.set(t.id, t);

    const enabledOverdueSet = new Set(enabledOverdueUserIds);
    let overdueTasks: OverdueTaskRow[] = [];
    if (enabledOverdueUserIds.length) {
      const maxToday = enabledOverdueUserIds.reduce((latest, userId) => {
        const tz = profileById.get(userId)?.timezone || "Asia/Kolkata";
        const day = todayString(tz);
        return day > latest ? day : latest;
      }, "");

      if (maxToday) {
        const { data, error } = await admin
          .from("tasks")
          .select("id, user_id, title, deadline_date, deadline_time, status, archived, trashed_at")
          .not("deadline_date", "is", null)
          .lt("deadline_date", maxToday)
          .order("deadline_date", { ascending: true })
          .limit(100);

        if (error) {
          return NextResponse.json(
            { ok: false, error: error.message },
            { status: isMissingRelationError(error) ? 503 : 500 }
          );
        }

        overdueTasks = ((data || []) as OverdueTaskRow[]).filter((task) => {
          if (!task.user_id || !task.deadline_date || task.trashed_at || task.archived) return false;
          if (task.status === "completed" || task.status === "cancelled") return false;
          if (!enabledOverdueSet.has(task.user_id)) return false;
          const tz = profileById.get(task.user_id)?.timezone || "Asia/Kolkata";
          return task.deadline_date < todayString(tz);
        });
      }
    }

    const emailCache = new Map<string, Promise<string | null>>();

    function resolveEmail(userId: string): Promise<string | null> {
      const cached = emailCache.get(userId);
      if (cached) return cached;
      const pending = (async () => {
        try {
          const { data, error } = await db.auth.admin.getUserById(userId);
          if (!error && data.user?.email) return data.user.email;
        } catch (e) {
          console.warn("[reminders] user email lookup failed", userId, e instanceof Error ? e.message : "unknown");
        }
        return profileById.get(userId)?.email || null;
      })();
      emailCache.set(userId, pending);
      return pending;
    }

    async function updateReminder(id: string, patch: Record<string, unknown>): Promise<boolean> {
      const { error } = await db
        .from("email_reminders")
        .update(patch)
        .eq("id", id)
        .eq("status", "pending");
      if (error) console.warn("[reminders] reminder update failed", id, error.message);
      return !error;
    }

    async function claimDelivery(
      userId: string,
      taskId: string,
      kind: string,
      dedupeKey: string
    ): Promise<"claimed" | "duplicate" | "error"> {
      const { data: claimed, error: claimErr } = await db
        .from("notification_logs")
        .upsert(
          {
            user_id: userId,
            task_id: taskId,
            kind,
            dedupe_key: dedupeKey
          },
          { onConflict: "user_id,dedupe_key", ignoreDuplicates: true }
        )
        .select("id");

      if (claimErr) {
        console.warn("[reminders] claim failed", claimErr.message);
        return "error";
      }
      return claimed && claimed.length ? "claimed" : "duplicate";
    }

    async function releaseClaim(userId: string, dedupeKey: string): Promise<boolean> {
      const { error } = await db
        .from("notification_logs")
        .delete()
        .eq("user_id", userId)
        .eq("dedupe_key", dedupeKey);
      if (error) {
        console.warn("[reminders] claim release failed", error.message);
        return false;
      }
      return true;
    }

    let sent = 0;
    let failed = 0;
    let cancelled = 0;
    let alreadySent = 0;
    let deferred = 0;
    let overdueSent = 0;
    let overdueFailed = 0;
    let overdueAlreadySent = 0;

    await mapWithConcurrency(reminders, CONCURRENCY, async (reminder) => {
      if (Date.now() > runDeadlineMs) {
        deferred++;
        return;
      }

      const task = taskById.get(reminder.task_id);
      if (!eligible(task, reminder) || !task) {
        await updateReminder(reminder.id, { status: "cancelled", error: null });
        cancelled++;
        return;
      }

      const profile = profileById.get(reminder.user_id);
      const tz = profile?.timezone || "Asia/Kolkata";
      const today = todayString(tz);
      const prefs = prefByUser.get(reminder.user_id) || null;

      if (!isReminderDayAllowed(prefs, reminder.days_before)) {
        await updateReminder(reminder.id, {
          status: "cancelled",
          error: "Disabled by notification preferences."
        });
        cancelled++;
        return;
      }

      if (isStaleReminder({
        reminderDate: reminder.reminder_date,
        deadlineDate: reminder.deadline_date,
        scheduledFor: reminder.scheduled_for,
        today,
        nowMs: Date.now()
      })) {
        await updateReminder(reminder.id, { status: "cancelled", error: "Reminder is stale." });
        cancelled++;
        return;
      }

      const to = await resolveEmail(reminder.user_id);
      if (!to) {
        await updateReminder(reminder.id, {
          status: "failed",
          error: "No email address on the user's account."
        });
        failed++;
        return;
      }

      const dedupeKey = reminderDedupeKey(task.id, reminder.deadline_date, reminder.days_before);
      const claim = await claimDelivery(reminder.user_id, task.id, "email_reminder", dedupeKey);
      if (claim === "error") {
        failed++;
        return;
      }
      if (claim === "duplicate") {
        await updateReminder(reminder.id, {
          status: "sent",
          sent_at: new Date().toISOString(),
          error: null
        });
        alreadySent++;
        return;
      }

      const days = daysRemaining(task.deadline_date, today, tz);
      try {
        await sendReminderEmail({
          to,
          title: task.title,
          deadlineDate: reminder.deadline_date,
          deadlineTime: task.deadline_time,
          daysRemaining: days ?? reminder.days_before,
          timezone: tz,
          displayName: profile?.display_name || undefined
        });
        await updateReminder(reminder.id, {
          status: "sent",
          sent_at: new Date().toISOString(),
          error: null
        });
        sent++;
      } catch (e) {
        const message = e instanceof Error ? e.message : "Email send failed.";
        const released = await releaseClaim(reminder.user_id, dedupeKey);
        const attempts = (reminder.attempts || 0) + 1;
        await updateReminder(reminder.id, {
          attempts,
          status: attempts >= 3 || !released ? "failed" : "pending",
          error: message.slice(0, 1000)
        });
        console.warn("[reminders] send failed", reminder.id, message);
        failed++;
      }
    });

    await mapWithConcurrency(overdueTasks, CONCURRENCY, async (task) => {
      if (Date.now() > runDeadlineMs) {
        deferred++;
        return;
      }
      if (!task.deadline_date || !task.user_id) return;

      const profile = profileById.get(task.user_id);
      const tz = profile?.timezone || "Asia/Kolkata";
      const today = todayString(tz);
      if (task.deadline_date >= today) return;

      const prefs = prefByUser.get(task.user_id) || null;
      if (!isOverdueReminderAllowed(prefs)) return;

      const to = await resolveEmail(task.user_id);
      if (!to) {
        overdueFailed++;
        return;
      }

      const dedupeKey = overdueReminderDedupeKey(task.id, today);
      const claim = await claimDelivery(task.user_id, task.id, "overdue_reminder", dedupeKey);
      if (claim === "error") {
        overdueFailed++;
        return;
      }
      if (claim === "duplicate") {
        overdueAlreadySent++;
        return;
      }

      try {
        await sendReminderEmail({
          to,
          title: task.title,
          deadlineDate: task.deadline_date,
          deadlineTime: task.deadline_time,
          daysRemaining: daysRemaining(task.deadline_date, today, tz) ?? -1,
          timezone: tz,
          displayName: profile?.display_name || undefined
        });
        overdueSent++;
        sent++;
      } catch (e) {
        const message = e instanceof Error ? e.message : "Email send failed.";
        await releaseClaim(task.user_id, dedupeKey);
        console.warn("[reminders] overdue send failed", task.id, message);
        overdueFailed++;
        failed++;
      }
    });

    return NextResponse.json({
      ok: true,
      processed: reminders.length + overdueTasks.length,
      sent,
      failed,
      cancelled,
      alreadySent,
      overdueSent,
      overdueFailed,
      overdueAlreadySent,
      deferred
    });
  } catch (e) {
    console.error("[reminders] run failed", e);
    return NextResponse.json(
      { ok: false, error: "Reminder service isn't available right now." },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return run(req);
}

export async function POST(req: NextRequest) {
  return run(req);
}
