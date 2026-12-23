import { NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/server-auth";
import {
  exchangeGoogleCode,
  fetchGoogleAccountEmail,
  getGoogleConfig
} from "@/lib/google-calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function settingsRedirect(req: NextRequest, params: Record<string, string>) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, "");
  const url = new URL("/settings", appUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const error = req.nextUrl.searchParams.get("error");
  if (error) {
    return settingsRedirect(req, { google_calendar: "error", message: "Google Calendar access was cancelled or denied. Please try again." });
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state) {
    return settingsRedirect(req, { google_calendar: "error", message: "Google Calendar authorization didn't finish. Please try again." });
  }

  const config = getGoogleConfig();
  const admin = getAdminClient();
  if (!config || !admin) {
    console.warn("Google Calendar callback unavailable", { configured: Boolean(config), admin: Boolean(admin) });
    return settingsRedirect(req, { google_calendar: "error", message: "Google Calendar isn't available right now. Please try again later." });
  }

  const { data: stateRow, error: stateErr } = await admin
    .from("google_calendar_oauth_states")
    .select("state, user_id, expires_at")
    .eq("state", state)
    .maybeSingle();

  if (stateErr) console.warn("Google Calendar OAuth state load failed", stateErr.message);
  if (stateErr || !stateRow) {
    return settingsRedirect(req, { google_calendar: "error", message: "This Google Calendar connection link has expired. Please try again." });
  }
  await admin.from("google_calendar_oauth_states").delete().eq("state", state);
  if (new Date(stateRow.expires_at as string).getTime() < Date.now()) {
    return settingsRedirect(req, { google_calendar: "error", message: "Google authorization timed out. Please try again." });
  }

  const userId = stateRow.user_id as string;

  try {
    const tokens = await exchangeGoogleCode(code, config);
    const existing = await admin
      .from("google_calendar_connections")
      .select("refresh_token")
      .eq("user_id", userId)
      .maybeSingle();

    const refreshToken = tokens.refresh_token || (existing.data?.refresh_token as string | null) || null;
    if (!refreshToken) {
      return settingsRedirect(req, { google_calendar: "error", message: "Google didn't grant ongoing access. Remove Second Brain AI from your Google account permissions and connect again." });
    }

    const googleEmail = await fetchGoogleAccountEmail(tokens.access_token);
    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
    const { error: upsertErr } = await admin.from("google_calendar_connections").upsert({
      user_id: userId,
      google_email: googleEmail,
      access_token: tokens.access_token,
      refresh_token: refreshToken,
      token_expires_at: expiresAt,
      scope: tokens.scope || null,
      calendar_id: "primary",
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
    if (upsertErr) {
      console.warn("Google Calendar connection save failed", upsertErr.message);
      return settingsRedirect(req, { google_calendar: "error", message: "Couldn't save your Google Calendar connection. Please try again." });
    }
    return settingsRedirect(req, { google_calendar: "connected" });
  } catch (e) {
    console.error("Google Calendar callback failed", e);
    return settingsRedirect(req, { google_calendar: "error", message: "Couldn't connect Google Calendar. Please try again." });
  }
}
