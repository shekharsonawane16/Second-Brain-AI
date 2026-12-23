import { NextRequest, NextResponse } from "next/server";
import { requireUser, getAdminClient } from "@/lib/server-auth";
import { CalendarSyncError } from "@/lib/google-calendar-sync";
import { isMissingDbObject, syncTaskForUser } from "@/lib/google-calendar-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SyncPayload = {
  action?: string;
  task_id?: string;
  client_event_id?: string | null;
  task?: { id?: string; google_event_id?: string | null };
};

function errorResponse(error: unknown) {
  if (error instanceof CalendarSyncError) {
    return NextResponse.json(
      { ok: false, error: error.message, code: error.code },
      { status: error.status, headers: { "Cache-Control": "private, no-store, max-age=0" } }
    );
  }
  if (isMissingDbObject(error as { code?: string; message?: string } | null)) {
    console.warn("Google Calendar sync unavailable", error);
    return NextResponse.json(
      { ok: false, error: "Google Calendar sync isn't available right now. Please try again later." },
      { status: 503 }
    );
  }
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) {
    return NextResponse.json(
      { ok: false, error: "Google Calendar needs to be reconnected. Disconnect and connect it again." },
      { status: 401 }
    );
  }
  console.error("Google Calendar sync failed", error);
  return NextResponse.json({ ok: false, error: "Couldn't sync that task with Google Calendar right now. Please try again." }, { status: 502 });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { user } = auth.ctx;

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Google Calendar sync unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Google Calendar isn't available right now. Please try again later." }, { status: 500 });
  }

  let payload: SyncPayload;
  try {
    payload = (await req.json()) as SyncPayload;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }

  const action = payload.action === "delete" ? "delete" : "upsert";
  const taskId = payload.task_id || payload.task?.id;
  if (typeof taskId !== "string" || !taskId.trim() || taskId.length > 200) {
    return NextResponse.json({ ok: false, error: "A valid task id is required." }, { status: 400 });
  }
  const clientEventId = typeof payload.client_event_id === "string"
    ? payload.client_event_id
    : typeof payload.task?.google_event_id === "string"
      ? payload.task.google_event_id
      : null;

  try {
    const result = await syncTaskForUser(admin, user.id, taskId.trim(), action, clientEventId);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch (error) {
    return errorResponse(error);
  }
}
