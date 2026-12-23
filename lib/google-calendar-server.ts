import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CalendarSyncError,
  syncTaskCalendarEvent,
  type CalendarSyncAction,
  type CalendarSyncOutcome,
  type CalendarTaskRecord
} from "./google-calendar-sync";
import {
  deleteGoogleEvent,
  findGoogleEventsByTaskId,
  getGoogleConfig,
  getGoogleEvent,
  insertGoogleEvent,
  refreshGoogleAccessToken,
  updateGoogleEvent
} from "./google-calendar";

type ConnectionRow = {
  user_id: string;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  calendar_id: string | null;
};

export interface ServerSyncOutcome extends CalendarSyncOutcome {
  ok: true;
  connected: boolean;
}

export interface CalendarSyncContext {
  accessToken: string;
  calendarId: string;
  timezone: string;
}

export function isMissingDbObject(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return ["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code || "") ||
    /column .* does not exist|could not find the table/i.test(error.message || "");
}

async function getValidAccessToken(
  admin: SupabaseClient,
  connection: ConnectionRow,
  userId: string
): Promise<string> {
  const expiresMs = connection.token_expires_at ? new Date(connection.token_expires_at).getTime() : 0;
  if (connection.access_token && expiresMs > Date.now() + 60_000) {
    return connection.access_token;
  }
  if (!connection.refresh_token) {
    throw new CalendarSyncError("Google Calendar needs to be reconnected. Disconnect and connect it again.", 401);
  }
  const config = getGoogleConfig();
  if (!config) throw new CalendarSyncError("Google Calendar isn't available right now. Please try again later.", 500);
  const tokens = await refreshGoogleAccessToken(connection.refresh_token, config);
  const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
  const { error } = await admin.from("google_calendar_connections").update({
    access_token: tokens.access_token,
    token_expires_at: expiresAt,
    ...(tokens.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
    updated_at: new Date().toISOString()
  }).eq("user_id", userId);
  if (error) console.warn("[calendar] token refresh save failed", error.message);
  return tokens.access_token;
}

export async function loadCalendarSyncContext(
  admin: SupabaseClient,
  userId: string
): Promise<CalendarSyncContext | null> {
  const { data: connection, error: connectionError } = await admin
    .from("google_calendar_connections")
    .select("user_id, access_token, refresh_token, token_expires_at, calendar_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (connectionError) {
    if (isMissingDbObject(connectionError)) {
      throw new CalendarSyncError("Google Calendar sync isn't available right now. Please try again later.", 503);
    }
    console.warn("Google Calendar sync connection load failed", connectionError);
    throw new CalendarSyncError("Google Calendar sync isn't available right now. Please try again later.", 500);
  }
  if (!connection) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("timezone")
    .eq("id", userId)
    .maybeSingle();

  try {
    const accessToken = await getValidAccessToken(admin, connection as ConnectionRow, userId);
    return {
      accessToken,
      calendarId: (connection as ConnectionRow).calendar_id || "primary",
      timezone: (profile?.timezone as string | null) || "Asia/Kolkata"
    };
  } catch (error) {
    if (error instanceof CalendarSyncError) throw error;
    const status = (error as { status?: number }).status;
    if (status === 400 || status === 401) {
      throw new CalendarSyncError(
        "Google Calendar authorization failed. Disconnect and reconnect Google Calendar.",
        401
      );
    }
    throw error;
  }
}

export async function syncTaskForUser(
  admin: SupabaseClient,
  userId: string,
  taskId: string,
  action: CalendarSyncAction,
  clientEventId?: string | null,
  preloaded?: CalendarSyncContext
): Promise<ServerSyncOutcome> {
  const context = preloaded || await loadCalendarSyncContext(admin, userId);
  if (!context) {
    return { ok: true, connected: false, synced: false, action: "skipped", reason: "not_connected" };
  }

  const { data: taskRow, error: taskError } = await admin
    .from("tasks")
    .select("id, title, description, deadline_date, deadline_time, status, archived, trashed_at, google_event_id, google_event_synced_at, created_at, updated_at")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();

  if (taskError) {
    if (isMissingDbObject(taskError)) {
      throw new CalendarSyncError("Google Calendar sync isn't available right now. Please try again later.", 503);
    }
    console.warn("Google Calendar sync task load failed", taskError);
    throw new CalendarSyncError("Google Calendar sync isn't available right now. Please try again later.", 500);
  }
  const task = (taskRow as CalendarTaskRecord | null) || null;
  if (action === "upsert" && !task) {
    throw new CalendarSyncError("Task was not found in your account.", 404, "not_found");
  }

  const { accessToken, calendarId, timezone } = context;
  const outcome = await syncTaskCalendarEvent({
    userId,
    taskId,
    action,
    timezone,
    task,
    clientEventId: clientEventId || null,
    adapters: {
      getEvent: (eventId) => getGoogleEvent(accessToken, calendarId, eventId),
      findEventsByTaskId: (id) => findGoogleEventsByTaskId(accessToken, calendarId, id),
      insertEvent: (body) => insertGoogleEvent(accessToken, calendarId, body),
      updateEvent: (eventId, body) => updateGoogleEvent(accessToken, calendarId, eventId, body),
      deleteEvent: (eventId) => deleteGoogleEvent(accessToken, calendarId, eventId),
      saveEventId: async (eventId) => {
        const { data, error } = await admin.from("tasks").update({
          google_event_id: eventId,
          google_event_synced_at: new Date().toISOString()
        }).eq("id", taskId).eq("user_id", userId).select("id");
        if (error) {
          if (isMissingDbObject(error)) {
            console.warn("Google Calendar sync unavailable", error);
            throw new CalendarSyncError("Google Calendar sync isn't available right now. Please try again later.", 503);
          }
          console.warn("Google Calendar event id save failed", error);
          throw new CalendarSyncError("Google event was saved, but the task couldn't be updated. Please try syncing again.", 500);
        }
        if (!data || data.length === 0) {
          throw new CalendarSyncError("Google event was updated but the task no longer exists.", 404, "not_found");
        }
      },
      clearEventId: async () => {
        const { error } = await admin.from("tasks").update({
          google_event_id: null,
          google_event_synced_at: null
        }).eq("id", taskId).eq("user_id", userId);
        if (error && !isMissingDbObject(error)) {
          console.warn("Google Calendar event id clear failed", error);
          throw new CalendarSyncError("Google Calendar couldn't be updated right now. Please try syncing again.", 500);
        }
      }
    }
  });

  return { ok: true, connected: true, ...outcome };
}
