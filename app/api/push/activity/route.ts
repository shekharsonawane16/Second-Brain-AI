import { NextRequest, NextResponse } from "next/server";
import {
  buildActivityMessage,
  isUserActivityEvent,
  noteCreatedDedupeKey,
  taskCompletedDedupeKey,
  taskCreatedDedupeKey,
  type ActivityPushPayload,
  type UserActivityEventType
} from "@/lib/activity-notifications";
import { dispatchActivityEvent } from "@/lib/push-activity-server";
import { getAdminClient, requireUser } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TaskRow = {
  id: string;
  user_id: string;
  title: string;
  deadline_date: string | null;
  status: string;
  completed_at: string | null;
  updated_at: string | null;
};

type NoteRow = { id: string; user_id: string; title: string };
type TaskNoteRow = { id: string; user_id: string; task_id: string; body: string };

function shortError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 160) : "activity push failed";
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const event = body?.event;
  const entityId = typeof body?.entity_id === "string" ? body.entity_id.trim() : "";
  if (!isUserActivityEvent(event) || !entityId || entityId.length > 200) {
    return NextResponse.json({ ok: false, error: "Invalid activity notification request." }, { status: 400 });
  }

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Activity push unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Notifications aren't available right now. Please try again later." }, { status: 503 });
  }

  let dedupeKey = "";
  let taskId: string | null = null;
  let payload: ActivityPushPayload | null = null;

  try {
    if (event === "task_created" || event === "task_completed") {
      const { data, error } = await admin
        .from("tasks")
        .select("id, user_id, title, deadline_date, status, completed_at, updated_at")
        .eq("id", entityId)
        .eq("user_id", auth.ctx.user.id)
        .maybeSingle();
      if (error) {
        return NextResponse.json({ ok: false, error: "Could not load the task." }, { status: 500 });
      }
      if (!data) {
        return NextResponse.json({ ok: false, error: "Activity not found." }, { status: 404 });
      }
      const task = data as TaskRow;
      taskId = task.id;
      if (event === "task_created") {
        dedupeKey = taskCreatedDedupeKey(task.id);
        payload = buildActivityMessage({
          event: "task_created",
          taskId: task.id,
          title: task.title,
          deadlineDate: task.deadline_date
        });
      } else {
        if (task.status !== "completed") {
          return NextResponse.json({ ok: true, sent: 0, skipped: "not_completed" });
        }
        const completedAt = task.completed_at || task.updated_at || "";
        if (!completedAt) {
          return NextResponse.json({ ok: true, sent: 0, skipped: "not_completed" });
        }
        dedupeKey = taskCompletedDedupeKey(task.id, completedAt);
        payload = buildActivityMessage({
          event: "task_completed",
          taskId: task.id,
          title: task.title
        });
      }
    } else if (event === "note_created") {
      const source = body?.entity_type === "task_note" ? "task_note" : "note";
      if (source === "task_note") {
        const { data, error } = await admin
          .from("task_notes")
          .select("id, user_id, task_id, body")
          .eq("id", entityId)
          .eq("user_id", auth.ctx.user.id)
          .maybeSingle();
        if (error) {
          return NextResponse.json({ ok: false, error: "Could not load the note." }, { status: 500 });
        }
        if (!data) {
          return NextResponse.json({ ok: false, error: "Activity not found." }, { status: 404 });
        }
        const note = data as TaskNoteRow;
        let taskTitle: string | null = null;
        if (note.task_id) {
          const { data: task } = await admin
            .from("tasks")
            .select("title")
            .eq("id", note.task_id)
            .eq("user_id", auth.ctx.user.id)
            .maybeSingle();
          if (task?.title) taskTitle = String(task.title);
        }
        dedupeKey = noteCreatedDedupeKey("task_note", note.id);
        payload = buildActivityMessage({
          event: "note_created",
          noteId: note.id,
          source: "task_note",
          title: note.body,
          taskTitle
        });
      } else {
        const { data, error } = await admin
          .from("notes")
          .select("id, user_id, title")
          .eq("id", entityId)
          .eq("user_id", auth.ctx.user.id)
          .maybeSingle();
        if (error) {
          return NextResponse.json({ ok: false, error: "Could not load the note." }, { status: 500 });
        }
        if (!data) {
          return NextResponse.json({ ok: false, error: "Activity not found." }, { status: 404 });
        }
        const note = data as NoteRow;
        dedupeKey = noteCreatedDedupeKey("note", note.id);
        payload = buildActivityMessage({
          event: "note_created",
          noteId: note.id,
          source: "note",
          title: note.title
        });
      }
    }
  } catch (error) {
    console.warn("activity push entity lookup failed", shortError(error));
    return NextResponse.json({ ok: false, error: "Could not load the activity." }, { status: 500 });
  }

  if (!payload || !dedupeKey) {
    return NextResponse.json({ ok: false, error: "Invalid activity notification request." }, { status: 400 });
  }

  try {
    const result = await dispatchActivityEvent({
      admin,
      userId: auth.ctx.user.id,
      event: event as UserActivityEventType,
      dedupeKey,
      payload,
      taskId
    });
    return NextResponse.json({
      ok: true,
      sent: result.sent,
      failed: result.failed,
      removed: result.removed,
      skipped: result.skipped
    });
  } catch (error) {
    console.warn("activity push dispatch failed", shortError(error));
    return NextResponse.json({ ok: true, sent: 0, skipped: "error" });
  }
}
