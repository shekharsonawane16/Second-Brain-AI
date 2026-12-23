// Server-side Google Calendar helpers using the official Calendar API v3 (REST).

import {
  buildGoogleEventBody,
  GOOGLE_CALENDAR_APP_MARKER,
  isOwnedByTask,
  type CalendarTaskRecord,
  type GoogleCalendarEventRecord
} from "./google-calendar-sync";

export { buildGoogleEventBody, isOwnedByTask };
export type CalendarTaskInput = CalendarTaskRecord;

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

export class GoogleApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
  }
}

export function getGoogleConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${appUrl}/api/calendar/google/callback`;
  return { clientId, clientSecret, redirectUri };
}

export function buildGoogleAuthUrl(state: string, config: GoogleOAuthConfig): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function postToken(params: Record<string, string>): Promise<GoogleTokens> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    cache: "no-store"
  });
  const data = (await res.json().catch(() => ({}))) as GoogleTokens & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    const message = data.error_description || data.error || `Google token request failed (${res.status}).`;
    throw new GoogleApiError(message, res.status >= 400 && res.status < 500 ? 400 : 502);
  }
  return data;
}

export async function exchangeGoogleCode(code: string, config: GoogleOAuthConfig): Promise<GoogleTokens> {
  return postToken({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code"
  });
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
  config: GoogleOAuthConfig
): Promise<GoogleTokens> {
  return postToken({
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token"
  });
}

export async function fetchGoogleAccountEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store"
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: string };
    return data.email || null;
  } catch {
    return null;
  }
}

export async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      cache: "no-store",
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(5000) : undefined
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type CalendarEvent = GoogleCalendarEventRecord & {
  extendedProperties?: { private?: Record<string, string> | null } | null;
};

async function calendarRequest<T>(
  accessToken: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {})
    },
    cache: "no-store"
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = data as { error?: { message?: string } } | null;
    throw new GoogleApiError(err?.error?.message || `Google Calendar request failed (${res.status}).`, res.status);
  }
  return data as T;
}

export async function getGoogleEvent(
  accessToken: string,
  calendarId: string,
  eventId: string
): Promise<CalendarEvent | null> {
  try {
    return await calendarRequest<CalendarEvent>(
      accessToken,
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
    );
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return null;
    throw e;
  }
}

export async function findGoogleEventsByTaskId(
  accessToken: string,
  calendarId: string,
  taskId: string
): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    privateExtendedProperty: `secondBrainTaskId=${taskId}`,
    maxResults: "10",
    showDeleted: "false"
  });
  const data = await calendarRequest<{ items?: CalendarEvent[] }>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`
  );
  return (data.items || []).filter((ev) => (
    ev.extendedProperties?.private?.app === GOOGLE_CALENDAR_APP_MARKER
  ));
}

export async function findGoogleEventByTaskId(
  accessToken: string,
  calendarId: string,
  taskId: string
): Promise<CalendarEvent | null> {
  const events = await findGoogleEventsByTaskId(accessToken, calendarId, taskId);
  return events.find((ev) => isOwnedByTask(ev, taskId)) || null;
}

export async function insertGoogleEvent(
  accessToken: string,
  calendarId: string,
  body: Record<string, unknown>
): Promise<CalendarEvent> {
  return calendarRequest<CalendarEvent>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", body: JSON.stringify(body) }
  );
}

export async function updateGoogleEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  body: Record<string, unknown>
): Promise<CalendarEvent> {
  return calendarRequest<CalendarEvent>(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "PATCH", body: JSON.stringify(body) }
  );
}

export async function deleteGoogleEvent(
  accessToken: string,
  calendarId: string,
  eventId: string
): Promise<void> {
  try {
    await calendarRequest<unknown>(
      accessToken,
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      { method: "DELETE" }
    );
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
    throw e;
  }
}
