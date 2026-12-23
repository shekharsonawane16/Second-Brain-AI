import { getSupabaseBrowser } from "./supabase";
import type { Task } from "./types";

async function authHeaders(): Promise<Record<string, string> | null> {
  const sb = getSupabaseBrowser();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : null;
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = await authHeaders();
  if (!headers) return { ok: false, error: "Sign in to a synced workspace to use Google Calendar." } as T;
  try {
    const res = await fetch(path, {
      cache: "no-store",
      ...init,
      headers: { ...headers, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) }
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ...(json as object), ok: false, error: (json as { error?: string }).error || "Could not complete that request. Please try again." } as T;
    }
    return json as T;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error." } as T;
  }
}

export interface GoogleCalendarStatus {
  ok: boolean;
  configured?: boolean;
  connected?: boolean;
  google_email?: string | null;
  calendar_id?: string | null;
  connected_at?: string | null;
  error?: string;
}

export interface GoogleCalendarDisconnectResult {
  ok: boolean;
  disconnected?: boolean;
  revoked?: boolean;
  warning?: string;
  error?: string;
}

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
  return requestJson<GoogleCalendarStatus>("/api/calendar/google/status", {
    method: "GET",
    cache: "no-store"
  });
}

export async function startGoogleCalendarConnect(): Promise<{ ok: boolean; url?: string; error?: string }> {
  return requestJson<{ ok: boolean; url?: string; error?: string }>("/api/calendar/google/connect", { method: "POST" });
}

export async function disconnectGoogleCalendar(): Promise<GoogleCalendarDisconnectResult> {
  return requestJson<GoogleCalendarDisconnectResult>("/api/calendar/google/disconnect", { method: "POST" });
}

export async function sendTestReminderEmail(): Promise<{ ok: boolean; to?: string; error?: string }> {
  return requestJson<{ ok: boolean; to?: string; error?: string }>("/api/reminders/test", { method: "POST" });
}

export interface CalendarSyncResult {
  ok: boolean;
  connected?: boolean;
  synced?: boolean;
  action?: "created" | "updated" | "deleted" | "skipped" | "not_found";
  event_id?: string;
  event_link?: string | null;
  reason?: string;
  error?: string;
}

export async function syncTaskToGoogleCalendar(
  task: Pick<Task, "id" | "google_event_id">,
  action: "upsert" | "delete" = "upsert"
): Promise<CalendarSyncResult | null> {
  if (!getSupabaseBrowser()) return null;
  const headers = await authHeaders();
  if (!headers) return null;
  try {
    const res = await fetch("/api/calendar/google/sync", {
      method: "POST",
      cache: "no-store",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        task_id: task.id,
        client_event_id: task.google_event_id || null
      })
    });
    const json = (await res.json().catch(() => ({}))) as CalendarSyncResult;
    if (!res.ok) return { ...json, ok: false, error: json.error || `Request failed (${res.status}).` };
    return json;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error." };
  }
}

export interface SyncExistingCalendarResult {
  ok: boolean;
  connected?: boolean;
  total_pending?: number;
  processed?: number;
  created?: number;
  updated?: number;
  skipped?: number;
  failed?: number;
  remaining?: number;
  errors?: Array<{ task_id: string; title: string; error: string }>;
  error?: string;
}

export async function syncExistingTasksToGoogleCalendar(): Promise<SyncExistingCalendarResult> {
  return requestJson<SyncExistingCalendarResult>("/api/calendar/google/sync-all", { method: "POST" });
}
