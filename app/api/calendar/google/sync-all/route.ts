import { NextRequest, NextResponse } from "next/server";
import { requireUser, getAdminClient } from "@/lib/server-auth";
import { CalendarSyncError, taskNeedsCalendarSync, type CalendarTaskRecord } from "@/lib/google-calendar-sync";
import { isMissingDbObject, loadCalendarSyncContext, syncTaskForUser, type CalendarSyncContext } from "@/lib/google-calendar-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BATCH_LIMIT = 12;
const BATCH_CONCURRENCY = 3;
const TASK_SCAN_LIMIT = 500;

type PendingTask = CalendarTaskRecord & { updated_at?: string | null };

function errorText(error: unknown): string {
  if (error instanceof CalendarSyncError) return error.message;
  console.error("Google Calendar sync-all task failed", error);
  return "Couldn't sync this task right now. Please try again.";
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { user } = auth.ctx;

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Google Calendar sync-all unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Google Calendar isn't available right now. Please try again later." }, { status: 500 });
  }
  const db = admin;

  let loadedContext: CalendarSyncContext | null;
  try {
    loadedContext = await loadCalendarSyncContext(db, user.id);
  } catch (error) {
    if (error instanceof CalendarSyncError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    }
    console.error("Google Calendar context load failed", error);
    return NextResponse.json(
      { ok: false, error: "Google Calendar isn't available right now. Please try again later." },
      { status: 500 }
    );
  }
  if (!loadedContext) {
    return NextResponse.json({
      ok: true,
      connected: false,
      total_pending: 0,
      processed: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      remaining: 0
    });
  }
  const context = loadedContext;

  const { data: rows, error: taskError } = await db
    .from("tasks")
    .select("id, title, description, deadline_date, deadline_time, status, archived, trashed_at, google_event_id, google_event_synced_at, updated_at")
    .eq("user_id", user.id)
    .is("trashed_at", null)
    .eq("archived", false)
    .neq("status", "cancelled")
    .order("updated_at", { ascending: false })
    .limit(TASK_SCAN_LIMIT);
  if (taskError) {
    const missing = isMissingDbObject(taskError);
    console.warn("Google Calendar sync-all task load failed", taskError.message);
    return NextResponse.json(
      { ok: false, error: "Google Calendar sync isn't available right now. Please try again later." },
      { status: missing ? 503 : 500 }
    );
  }

  const pending = ((rows || []) as PendingTask[]).filter(taskNeedsCalendarSync);
  const batch = pending.slice(0, BATCH_LIMIT);
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  let attempted = 0;
  let disconnected = false;
  const errors: Array<{ task_id: string; title: string; error: string }> = [];
  let cursor = 0;

  async function worker() {
    while (!disconnected) {
      const index = cursor++;
      if (index >= batch.length) return;
      const task = batch[index];
      attempted++;
      try {
        const result = await syncTaskForUser(db, user.id, task.id, "upsert", null, context);
        if (!result.connected) {
          disconnected = true;
          return;
        }
        if (result.action === "created") created++;
        else if (result.action === "updated") updated++;
        else skipped++;
      } catch (error) {
        failed++;
        errors.push({ task_id: task.id, title: task.title, error: errorText(error) });
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403) disconnected = true;
      }
    }
  }

  await Promise.all(Array.from(
    { length: Math.min(BATCH_CONCURRENCY, batch.length) },
    () => worker()
  ));

  const remaining = disconnected
    ? Math.max(0, pending.length - Math.max(0, attempted - failed))
    : Math.max(0, pending.length - batch.length) + failed;
  const response = NextResponse.json({
    ok: true,
    connected: !disconnected,
    total_pending: pending.length,
    processed: attempted,
    created,
    updated,
    skipped,
    failed,
    remaining,
    errors: errors.slice(0, 5),
    ...(disconnected ? { error: "Google Calendar is no longer connected." } : {})
  });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}
