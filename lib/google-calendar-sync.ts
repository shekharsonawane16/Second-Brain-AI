import crypto from "node:crypto";

export const GOOGLE_CALENDAR_APP_MARKER = "second-brain-ai";

export class CalendarSyncError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 500, code?: string) {
    super(message);
    this.name = "CalendarSyncError";
    this.status = status;
    this.code = code;
  }
}

export interface CalendarTaskRecord {
  id: string;
  title: string;
  description?: string | null;
  deadline_date: string | null;
  deadline_time?: string | null;
  status?: string | null;
  archived?: boolean | null;
  trashed_at?: string | null;
  google_event_id?: string | null;
  google_event_synced_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface GoogleCalendarEventRecord {
  id: string;
  htmlLink?: string;
  extendedProperties?: { private?: Record<string, string> | null } | null;
}

export type CalendarSyncAction = "upsert" | "delete";

export type CalendarSyncOutcomeName = "created" | "updated" | "deleted" | "skipped" | "not_found";

export interface CalendarSyncOutcome {
  synced: boolean;
  action: CalendarSyncOutcomeName;
  event_id?: string;
  event_link?: string | null;
  reason?: string;
}

export interface CalendarSyncAdapters {
  getEvent(eventId: string): Promise<GoogleCalendarEventRecord | null>;
  findEventsByTaskId(taskId: string): Promise<GoogleCalendarEventRecord[]>;
  insertEvent(body: Record<string, unknown>): Promise<GoogleCalendarEventRecord>;
  updateEvent(eventId: string, body: Record<string, unknown>): Promise<GoogleCalendarEventRecord>;
  deleteEvent(eventId: string): Promise<void>;
  saveEventId(eventId: string): Promise<void>;
  clearEventId(): Promise<void>;
}

export interface CalendarSyncRequest {
  userId: string;
  taskId: string;
  action: CalendarSyncAction;
  timezone: string;
  task: CalendarTaskRecord | null;
  clientEventId?: string | null;
  adapters: CalendarSyncAdapters;
}

function formatDateUTC(d: Date): string {
  return `${d.getUTCFullYear()}-${`${d.getUTCMonth() + 1}`.padStart(2, "0")}-${`${d.getUTCDate()}`.padStart(2, "0")}`;
}

function nextCalendarDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return formatDateUTC(dt);
}

function addOneHourLocal(dateStr: string, timeStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0));
  dt.setUTCHours(dt.getUTCHours() + 1);
  return `${formatDateUTC(dt)}T${`${dt.getUTCHours()}`.padStart(2, "0")}:${`${dt.getUTCMinutes()}`.padStart(2, "0")}:00`;
}

export function normalizeCalendarTimezone(timezone?: string | null): string {
  return timezone?.trim() || "Asia/Kolkata";
}

export function isTaskEligibleForCalendar(task: CalendarTaskRecord): boolean {
  return Boolean(
    task.deadline_date &&
    /^\d{4}-\d{2}-\d{2}$/.test(task.deadline_date) &&
    !task.trashed_at &&
    !task.archived &&
    task.status !== "cancelled"
  );
}

export function taskNeedsCalendarSync(task: CalendarTaskRecord & { updated_at?: string | null }): boolean {
  if (!isTaskEligibleForCalendar(task)) return false;
  if (!task.google_event_id || !task.google_event_synced_at) return true;
  if (!task.updated_at) return true;
  const updated = new Date(task.updated_at).getTime();
  const synced = new Date(task.google_event_synced_at).getTime();
  return Number.isNaN(updated) || Number.isNaN(synced) || updated > synced;
}

export function buildGoogleEventBody(
  task: CalendarTaskRecord,
  timezone: string,
  userId?: string
): Record<string, unknown> {
  if (!task.deadline_date) throw new CalendarSyncError("Task has no deadline date.", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(task.deadline_date)) {
    throw new CalendarSyncError("Deadline date must use yyyy-MM-dd.", 400);
  }
  const tz = normalizeCalendarTimezone(timezone);
  const time = task.deadline_time ? task.deadline_time.slice(0, 5) : "";
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new CalendarSyncError("Deadline time must use HH:mm.", 400);
  }
  const descriptionParts = [
    task.description?.trim() || "",
    `Status: ${task.status || "todo"}`,
    "Synced from Second Brain AI"
  ].filter(Boolean);

  const timing = time
    ? {
        start: { dateTime: `${task.deadline_date}T${time}:00`, timeZone: tz },
        end: { dateTime: addOneHourLocal(task.deadline_date, time), timeZone: tz }
      }
    : {
        start: { date: task.deadline_date },
        end: { date: nextCalendarDate(task.deadline_date) }
      };

  const metadata: Record<string, string> = {
    app: GOOGLE_CALENDAR_APP_MARKER,
    secondBrainTaskId: task.id
  };
  if (userId) metadata.secondBrainUserId = userId;

  return {
    ...timing,
    summary: task.title,
    description: descriptionParts.join("\n\n"),
    extendedProperties: { private: metadata }
  };
}

export function isOwnedByTask(
  event: GoogleCalendarEventRecord | null | undefined,
  taskId: string,
  userId?: string
): boolean {
  const priv = event?.extendedProperties?.private;
  if (!priv || priv.app !== GOOGLE_CALENDAR_APP_MARKER || priv.secondBrainTaskId !== taskId) {
    return false;
  }
  if (userId && priv.secondBrainUserId && priv.secondBrainUserId !== userId) return false;
  return true;
}

export function deterministicGoogleEventId(userId: string, taskId: string, revision = "initial"): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${userId}\u0000${taskId}\u0000${revision}`)
    .digest("hex");
  return `sbt${digest.slice(0, 48)}`;
}

async function findOwnedEvent(
  adapters: CalendarSyncAdapters,
  taskId: string,
  userId: string
): Promise<GoogleCalendarEventRecord | null> {
  const events = await adapters.findEventsByTaskId(taskId);
  return events.find((event) => isOwnedByTask(event, taskId, userId)) || null;
}

function errorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function eventSavedOutcome(event: GoogleCalendarEventRecord, action: "created" | "updated"): CalendarSyncOutcome {
  return {
    synced: true,
    action,
    event_id: event.id,
    event_link: event.htmlLink || null
  };
}

export async function syncTaskCalendarEvent(request: CalendarSyncRequest): Promise<CalendarSyncOutcome> {
  const { userId, taskId, action, timezone, task, adapters } = request;
  if (!userId || !taskId) throw new CalendarSyncError("A user and task id are required.", 400);
  if (task && task.id !== taskId) throw new CalendarSyncError("Task id mismatch.", 400);

  let owned: GoogleCalendarEventRecord | null = null;
  const candidateId = (task ? task.google_event_id : null) || request.clientEventId || null;
  if (candidateId) {
    const candidate = await adapters.getEvent(candidateId);
    if (candidate && isOwnedByTask(candidate, taskId, userId)) owned = candidate;
  }

  if (action === "delete") {
    if (!owned) owned = await findOwnedEvent(adapters, taskId, userId);
    if (owned) {
      await adapters.deleteEvent(owned.id);
      await adapters.clearEventId();
      return { synced: true, action: "deleted", event_id: owned.id };
    }
    await adapters.clearEventId();
    return { synced: false, action: "not_found", reason: "not_found" };
  }

  if (!task) throw new CalendarSyncError("Task was not found in your account.", 404, "not_found");

  if (!isTaskEligibleForCalendar(task)) {
    if (!owned) owned = await findOwnedEvent(adapters, taskId, userId);
    if (owned) {
      await adapters.deleteEvent(owned.id);
      await adapters.clearEventId();
      return { synced: true, action: "deleted", event_id: owned.id, reason: "not_eligible" };
    }
    await adapters.clearEventId();
    return { synced: false, action: "skipped", reason: "not_eligible" };
  }

  const body = buildGoogleEventBody(task, timezone, userId);

  if (owned) {
    try {
      const updated = await adapters.updateEvent(owned.id, body);
      await adapters.saveEventId(updated.id);
      return eventSavedOutcome(updated, "updated");
    } catch (error) {
      const status = errorStatus(error);
      if (status !== 404 && status !== 410) throw error;
      owned = null;
    }
  }

  if (!owned) {
    const found = await findOwnedEvent(adapters, taskId, userId);
    if (found) {
      try {
        const updated = await adapters.updateEvent(found.id, body);
        await adapters.saveEventId(updated.id);
        return eventSavedOutcome(updated, "updated");
      } catch (error) {
        const status = errorStatus(error);
        if (status !== 404 && status !== 410) throw error;
      }
    }
  }

  const revision = task.updated_at || task.created_at || "initial";
  const deterministicId = deterministicGoogleEventId(userId, taskId, revision);
  const insertBody = { ...body, id: deterministicId };
  try {
    const created = await adapters.insertEvent(insertBody);
    await adapters.saveEventId(created.id);
    return eventSavedOutcome(created, "created");
  } catch (error) {
    if (errorStatus(error) !== 409) throw error;
    const conflict = await adapters.getEvent(deterministicId);
    if (conflict && isOwnedByTask(conflict, taskId, userId)) {
      const updated = await adapters.updateEvent(conflict.id, body);
      await adapters.saveEventId(updated.id);
      return eventSavedOutcome(updated, "updated");
    }
    // A deleted Google event id can remain reserved. Fall back to a
    // Google-generated id when the deterministic slot is occupied by a tombstone.
    const created = await adapters.insertEvent(body);
    await adapters.saveEventId(created.id);
    return eventSavedOutcome(created, "created");
  }
}
