import { NextRequest, NextResponse } from "next/server";
import webpush from "web-push";
import { timingSafeEqual } from "node:crypto";
import { getAdminClient } from "@/lib/server-auth";
import { configureWebPush } from "@/lib/push-server";
import {
  claimDecision,
  deadlinePushDedupeKey,
  deadlineReminderDaysForTask,
  isDeadlineWindowOpen,
  isPushChannelEnabled,
  isPushSummaryEnabled,
  isPushTaskActive,
  isSummarySlotDue,
  localClock,
  nextAttemptStatus,
  normalizePushSlots,
  PUSH_MAX_ATTEMPTS,
  summaryPushDedupeKey,
  type LocalClock,
  type PushPreferences
} from "@/lib/push-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RUN_BUDGET_MS = 45_000;
const CONCURRENCY = 5;
const PUSH_TTL = 3600;

type PrefRow = PushPreferences & { user_id: string };
type ProfileRow = { id: string; timezone: string | null };
type SubRow = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
type TaskRow = {
  id: string;
  user_id: string;
  title: string;
  deadline_date: string | null;
  priority: "critical" | "high" | "normal";
  is_today_focus: boolean;
  status: string;
  archived: boolean | null;
  trashed_at: string | null;
};
type LogRow = {
  id: string;
  user_id: string;
  dedupe_key: string;
  status: string;
  attempts: number;
  updated_at: string | null;
};
type Candidate = {
  user_id: string;
  kind: "push_deadline" | "push_summary";
  dedupe_key: string;
  task_id: string | null;
  title: string;
  body: string;
  url: string;
  tag: string;
  attempts: number;
  log: LogRow | null;
};

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = req.headers.get("x-cron-secret") || req.nextUrl.searchParams.get("secret") || "";
  const authorization = req.headers.get("authorization") || "";
  const bearer = authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : "";
  return safeEqual(provided, secret) || safeEqual(bearer, secret);
}

function isMissingRelationError(error: { code?: string } | null | undefined): boolean {
  return ["42P01", "PGRST205", "42703", "PGRST204"].includes(error?.code || "");
}

function logKey(userId: string, dedupeKey: string): string {
  return `${userId}\u0000${dedupeKey}`;
}

function slotGreeting(slot: string): string {
  const hour = Number(slot.slice(0, 2));
  if (hour < 9) return "Good morning";
  if (hour < 16) return "Midday check-in";
  return "Evening wrap-up";
}

function buildSummaryMessage(slot: string, tasks: TaskRow[], today: string): { title: string; body: string } {
  const pending = tasks.filter(
    (task) =>
      isPushTaskActive(task) &&
      ((task.deadline_date && task.deadline_date <= today) || task.is_today_focus)
  );
  const overdue = pending.filter((task) => task.deadline_date && task.deadline_date < today).length;
  const dueToday = pending.filter((task) => task.deadline_date === today).length;
  const rank = { critical: 0, high: 1, normal: 2 } as const;
  pending.sort((a, b) => {
    const ad = a.deadline_date || "9999-12-31";
    const bd = b.deadline_date || "9999-12-31";
    return ad === bd ? rank[a.priority] - rank[b.priority] : ad < bd ? -1 : 1;
  });

  const title = pending.length
    ? `${slotGreeting(slot)} — ${pending.length} task${pending.length === 1 ? "" : "s"} today`
    : `${slotGreeting(slot)} — all clear`;

  let body: string;
  if (!pending.length) {
    body = "No pending tasks today. Enjoy the clear schedule.";
  } else {
    const bits: string[] = [];
    if (overdue) bits.push(`${overdue} overdue`);
    if (dueToday) bits.push(`${dueToday} due today`);
    if (!overdue && !dueToday) bits.push(`${pending.length} on your list`);
    const next = pending.slice(0, 3).map((task) => task.title).join(", ");
    body = `${bits.join(" · ")}. Next: ${next}${pending.length > 3 ? `, +${pending.length - 3} more` : ""}`;
  }
  return { title, body };
}

function buildDeadlineMessage(task: TaskRow, daysBefore: number): { title: string; body: string; url: string; tag: string } {
  const remaining =
    daysBefore === 0 ? "Due today" : daysBefore === 1 ? "Due tomorrow" : `Due in ${daysBefore} days`;
  const title = `Second Brain AI — ${remaining}`;
  const body = `${task.title.trim() || "Untitled task"} · deadline ${task.deadline_date}`;
  return { title, body, url: "/all", tag: `sb-deadline-${task.id}-${daysBefore}` };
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
    console.warn("Push send unavailable: missing admin client");
    return NextResponse.json(
      { ok: false, error: "Notification service isn't available right now." },
      { status: 503 }
    );
  }
  const db = admin;
  if (!configureWebPush()) {
    console.warn("Push send unavailable: missing VAPID configuration");
    return NextResponse.json(
      { ok: false, error: "Notification service isn't available right now." },
      { status: 500 }
    );
  }

  const forcedSlot = req.nextUrl.searchParams.get("slot");

  try {
    const { data: prefRows, error: prefErr } = await db
      .from("notification_preferences")
      .select("user_id, enabled, days_before, daily_summary, push_enabled, push_slots");
    if (prefErr) {
      console.warn("Push send preferences load failed", prefErr);
      return NextResponse.json(
        { ok: false, error: "Notification service isn't available right now." },
        { status: isMissingRelationError(prefErr) ? 503 : 500 }
      );
    }

    const prefs = ((prefRows || []) as PrefRow[]).filter((pref) => isPushChannelEnabled(pref));
    if (!prefs.length) {
      return NextResponse.json({ ok: true, users: 0, sent: 0, note: "no push-enabled users" });
    }

    const profileIds = [...new Set(prefs.map((pref) => pref.user_id))];
    const { data: profileRows, error: profileErr } = await db
      .from("profiles")
      .select("id, timezone")
      .in("id", profileIds);
    if (profileErr) {
      console.warn("Push send profiles load failed", profileErr);
      return NextResponse.json(
        { ok: false, error: "Notification service isn't available right now." },
        { status: isMissingRelationError(profileErr) ? 503 : 500 }
      );
    }
    const timezoneByUser = new Map<string, string>();
    for (const profile of (profileRows || []) as ProfileRow[]) {
      timezoneByUser.set(profile.id, profile.timezone || "Asia/Kolkata");
    }

    const nowByUser = new Map<string, LocalClock>();
    const prefByUser = new Map<string, PrefRow>();
    const activeUserIds: string[] = [];
    for (const pref of prefs) {
      const clock = localClock(timezoneByUser.get(pref.user_id) || "Asia/Kolkata");
      nowByUser.set(pref.user_id, clock);
      prefByUser.set(pref.user_id, pref);

      const summaryDue =
        isPushSummaryEnabled(pref) &&
        normalizePushSlots(pref.push_slots).some((slot) =>
          forcedSlot ? slot === forcedSlot : isSummarySlotDue(clock.minutes, slot)
        );
      if (isDeadlineWindowOpen(clock.minutes) || summaryDue) {
        activeUserIds.push(pref.user_id);
      }
    }

    if (!activeUserIds.length) {
      return NextResponse.json({ ok: true, users: 0, sent: 0, note: "not a notification window" });
    }

    const { data: subRows, error: subErr } = await db
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", activeUserIds);
    if (subErr) {
      console.warn("Push send subscriptions load failed", subErr);
      return NextResponse.json(
        { ok: false, error: "Notification service isn't available right now." },
        { status: isMissingRelationError(subErr) ? 503 : 500 }
      );
    }

    const subsByUser = new Map<string, SubRow[]>();
    for (const sub of (subRows || []) as SubRow[]) {
      const list = subsByUser.get(sub.user_id) || [];
      list.push(sub);
      subsByUser.set(sub.user_id, list);
    }
    const usersWithSubs = activeUserIds.filter((userId) => (subsByUser.get(userId) || []).length > 0);
    if (!usersWithSubs.length) {
      return NextResponse.json({ ok: true, users: 0, sent: 0, note: "no subscribed devices" });
    }

    const { data: taskRows, error: taskErr } = await db
      .from("tasks")
      .select("id, user_id, title, deadline_date, priority, is_today_focus, status, archived, trashed_at")
      .in("user_id", usersWithSubs);
    if (taskErr) {
      console.warn("Push send tasks load failed", taskErr);
      return NextResponse.json(
        { ok: false, error: "Notification service isn't available right now." },
        { status: isMissingRelationError(taskErr) ? 503 : 500 }
      );
    }

    const tasksByUser = new Map<string, TaskRow[]>();
    for (const task of (taskRows || []) as TaskRow[]) {
      const list = tasksByUser.get(task.user_id) || [];
      list.push(task);
      tasksByUser.set(task.user_id, list);
    }

    const candidates: Candidate[] = [];
    for (const userId of usersWithSubs) {
      const pref = prefByUser.get(userId);
      const clock = nowByUser.get(userId);
      if (!pref || !clock) continue;
      const userTasks = tasksByUser.get(userId) || [];

      if (isDeadlineWindowOpen(clock.minutes)) {
        for (const task of userTasks) {
          const daysBefore = deadlineReminderDaysForTask(task, clock.date, pref);
          if (daysBefore === null || !task.deadline_date) continue;
          const message = buildDeadlineMessage(task, daysBefore);
          candidates.push({
            user_id: userId,
            kind: "push_deadline",
            dedupe_key: deadlinePushDedupeKey(task.id, task.deadline_date, daysBefore),
            task_id: task.id,
            ...message,
            attempts: 0,
            log: null
          });
        }
      }

      if (isPushSummaryEnabled(pref)) {
        const slots = normalizePushSlots(pref.push_slots);
        for (const slot of slots) {
          if (forcedSlot ? slot !== forcedSlot : !isSummarySlotDue(clock.minutes, slot)) continue;
          const message = buildSummaryMessage(slot, userTasks, clock.date);
          candidates.push({
            user_id: userId,
            kind: "push_summary",
            dedupe_key: summaryPushDedupeKey(clock.date, slot),
            task_id: null,
            ...message,
            url: "/my-day",
            tag: `tf-${slot}`,
            attempts: 0,
            log: null
          });
        }
      }
    }

    if (!candidates.length) {
      return NextResponse.json({ ok: true, users: usersWithSubs.length, sent: 0, note: "no notifications due" });
    }

    const dedupeKeys = [...new Set(candidates.map((candidate) => candidate.dedupe_key))];
    const candidateUserIds = [...new Set(candidates.map((candidate) => candidate.user_id))];
    const { data: logRows, error: logErr } = await db
      .from("notification_logs")
      .select("id, user_id, dedupe_key, status, attempts, updated_at")
      .in("user_id", candidateUserIds)
      .in("dedupe_key", dedupeKeys);
    if (logErr) {
      console.warn("Push send log load failed", logErr);
      return NextResponse.json(
        { ok: false, error: "Notification service isn't available right now." },
        { status: isMissingRelationError(logErr) ? 503 : 500 }
      );
    }

    const logByKey = new Map<string, LogRow>();
    for (const log of (logRows || []) as LogRow[]) {
      logByKey.set(logKey(log.user_id, log.dedupe_key), log);
    }

    const nowMs = Date.now();
    let duplicate = 0;
    let inFlight = 0;
    let exhausted = 0;
    const dueCandidates: Candidate[] = [];
    for (const candidate of candidates) {
      const log = logByKey.get(logKey(candidate.user_id, candidate.dedupe_key)) || null;
      const decision = claimDecision(log, nowMs);
      if (decision === "duplicate") {
        duplicate++;
        continue;
      }
      if (decision === "in_flight") {
        inFlight++;
        continue;
      }
      if (decision === "exhausted") {
        exhausted++;
        continue;
      }
      candidate.log = log;
      candidate.attempts = Number(log?.attempts || 0);
      dueCandidates.push(candidate);
    }

    if (!dueCandidates.length) {
      return NextResponse.json({
        ok: true,
        users: usersWithSubs.length,
        sent: 0,
        duplicate,
        inFlight,
        exhausted,
        note: "notifications already handled"
      });
    }

    const runDeadlineMs = Date.now() + RUN_BUDGET_MS;
    const deadIds = new Set<string>();
    let sent = 0;
    let failed = 0;
    let deviceFailures = 0;
    let notificationsSent = 0;
    let deadlineSent = 0;
    let summarySent = 0;
    let retried = 0;
    let skipped = 0;
    let deferred = 0;

    async function claim(candidate: Candidate): Promise<string | null> {
      const nowIso = new Date().toISOString();
      if (candidate.log) {
        const { data, error } = await db
          .from("notification_logs")
          .update({ status: "pending", sent_at: null, updated_at: nowIso })
          .eq("id", candidate.log.id)
          .eq("status", candidate.log.status)
          .eq("attempts", candidate.log.attempts)
          .eq("updated_at", candidate.log.updated_at || "")
          .select("id");
        if (error) {
          console.warn("push claim update failed", error.code || "unknown");
          return null;
        }
        return data && data.length ? candidate.log.id : null;
      }

      const { data, error } = await db
        .from("notification_logs")
        .upsert(
          {
            user_id: candidate.user_id,
            task_id: candidate.task_id,
            kind: candidate.kind,
            dedupe_key: candidate.dedupe_key,
            status: "pending",
            attempts: 0,
            sent_at: null,
            last_error: null,
            updated_at: nowIso
          },
          { onConflict: "user_id,dedupe_key", ignoreDuplicates: true }
        )
        .select("id");
      if (error) {
        console.warn("push claim insert failed", error.code || "unknown");
        return null;
      }
      return data && data.length ? (data[0] as { id: string }).id : null;
    }

    async function updateLog(logId: string, patch: Record<string, unknown>): Promise<boolean> {
      const { error } = await db.from("notification_logs").update(patch).eq("id", logId);
      if (error) {
        console.warn("push log update failed", error.code || "unknown");
        return false;
      }
      return true;
    }

    async function deliver(
      candidate: Candidate,
      subs: SubRow[]
    ): Promise<{ sent: number; failed: number; reasons: string[]; deadIds: string[] }> {
      const payload = JSON.stringify({
        title: candidate.title,
        body: candidate.body,
        url: candidate.url,
        tag: candidate.tag,
        icon: "/icons/icon-192.png"
      });
      let sentCount = 0;
      const reasons: string[] = [];
      const dead: string[] = [];

      await Promise.allSettled(
        subs.map(async (sub) => {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
              { TTL: PUSH_TTL, urgency: "high" }
            );
            sentCount++;
          } catch (error) {
            const status = (error as { statusCode?: number }).statusCode;
            const message = (error as Error).message || "unknown";
            if (status === 404 || status === 410) dead.push(sub.id);
            console.warn("push delivery failed", candidate.kind, status || "ERR", message.slice(0, 120));
            reasons.push(`${status || "ERR"}: ${message.slice(0, 120)}`);
          }
        })
      );

      return { sent: sentCount, failed: reasons.length, reasons, deadIds: dead };
    }

    await mapWithConcurrency(dueCandidates, CONCURRENCY, async (candidate) => {
      if (Date.now() > runDeadlineMs) {
        deferred++;
        return;
      }

      const subs = subsByUser.get(candidate.user_id) || [];
      if (!subs.length) {
        skipped++;
        return;
      }

      const logId = await claim(candidate);
      if (!logId) {
        skipped++;
        return;
      }

      const result = await deliver(candidate, subs);
      for (const id of result.deadIds) deadIds.add(id);
      deviceFailures += result.failed;
      const attempts = candidate.attempts + 1;
      const nowIso = new Date().toISOString();

      if (result.sent > 0) {
        await updateLog(logId, {
          status: "sent",
          attempts,
          sent_at: nowIso,
          last_error: null,
          updated_at: nowIso
        });
        sent += result.sent;
        notificationsSent++;
        if (candidate.kind === "push_deadline") deadlineSent++;
        else summarySent++;
        if (candidate.attempts > 0) retried++;
      } else {
        const liveSubs = subs.length - result.deadIds.length;
        const status = liveSubs === 0 ? "failed" : nextAttemptStatus(attempts);
        await updateLog(logId, {
          status,
          attempts,
          sent_at: null,
          last_error: (result.reasons.join("; ") || "Push delivery failed.").slice(0, 1000),
          updated_at: nowIso
        });
        failed++;
        if (candidate.attempts > 0) retried++;
      }
    });

    let removed = 0;
    if (deadIds.size) {
      const { data: deleted, error: deleteErr } = await db
        .from("push_subscriptions")
        .delete()
        .in("id", [...deadIds])
        .select("id");
      if (deleteErr) {
        console.warn("push dead subscription cleanup failed", deleteErr.code || "unknown");
      } else {
        removed = deleted?.length || 0;
      }
    }

    return NextResponse.json({
      ok: true,
      users: usersWithSubs.length,
      candidates: candidates.length,
      notificationsSent,
      deadlineSent,
      summarySent,
      sent,
      failed,
      deviceFailures,
      retried,
      duplicate,
      inFlight,
      exhausted,
      skipped,
      deferred,
      removed,
      maxAttempts: PUSH_MAX_ATTEMPTS
    });
  } catch (error) {
    console.error("push runner failed", error);
    return NextResponse.json(
      { ok: false, error: "Notification service isn't available right now." },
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
