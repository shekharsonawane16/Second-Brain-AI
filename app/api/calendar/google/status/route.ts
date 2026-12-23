import { NextRequest, NextResponse } from "next/server";
import { requireUser, getAdminClient } from "@/lib/server-auth";
import { getGoogleConfig } from "@/lib/google-calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Google Calendar status unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Google Calendar isn't available right now. Please try again later." }, { status: 500 });
  }

  const { data, error } = await admin
    .from("google_calendar_connections")
    .select("google_email, calendar_id, connected_at, token_expires_at")
    .eq("user_id", auth.ctx.user.id)
    .maybeSingle();

  const noStore = { "Cache-Control": "private, no-store, max-age=0" };
  if (error) {
    const missing = ["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code || "");
    console.warn("Google Calendar status load failed", error.message);
    return NextResponse.json(
      { ok: false, error: "Google Calendar isn't available right now. Please try again later." },
      { status: missing ? 503 : 500, headers: noStore }
    );
  }

  return NextResponse.json({
    ok: true,
    configured: Boolean(getGoogleConfig()),
    connected: Boolean(data),
    google_email: (data?.google_email as string | null) || null,
    calendar_id: (data?.calendar_id as string | null) || null,
    connected_at: (data?.connected_at as string | null) || null
  }, { headers: noStore });
}
