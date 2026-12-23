import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { requireUser, getAdminClient } from "@/lib/server-auth";
import { buildGoogleAuthUrl, getGoogleConfig } from "@/lib/google-calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const config = getGoogleConfig();
  if (!config) {
    console.warn("Google Calendar connect unavailable: missing configuration");
    return NextResponse.json(
      { ok: false, error: "Google Calendar isn't available right now. Please try again later." },
      { status: 503 }
    );
  }

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Google Calendar connect unavailable: missing admin client");
    return NextResponse.json(
      { ok: false, error: "Google Calendar isn't available right now. Please try again later." },
      { status: 500 }
    );
  }

  const state = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  await admin.from("google_calendar_oauth_states").delete().eq("user_id", auth.ctx.user.id).lt("expires_at", new Date().toISOString());
  const { error } = await admin.from("google_calendar_oauth_states").insert({
    state,
    user_id: auth.ctx.user.id,
    expires_at: expiresAt
  });
  if (error) {
    const missing = ["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code || "");
    console.warn("Google Calendar connect state save failed", error.message);
    return NextResponse.json(
      { ok: false, error: "Google Calendar isn't available right now. Please try again later." },
      { status: missing ? 503 : 500 }
    );
  }

  return NextResponse.json({ ok: true, url: buildGoogleAuthUrl(state, config) });
}
