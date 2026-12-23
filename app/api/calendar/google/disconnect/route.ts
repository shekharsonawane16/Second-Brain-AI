import { NextRequest, NextResponse } from "next/server";
import { requireUser, getAdminClient } from "@/lib/server-auth";
import { revokeGoogleToken } from "@/lib/google-calendar";
import { disconnectGoogleCalendarForUser } from "@/lib/google-calendar-disconnect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Google Calendar disconnect unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Google Calendar isn't available right now. Please try again later." }, { status: 500 });
  }
  const userId = auth.ctx.user.id;

  const result = await disconnectGoogleCalendarForUser({
    loadConnection: async () => {
      const { data, error } = await admin
        .from("google_calendar_connections")
        .select("refresh_token, access_token")
        .eq("user_id", userId)
        .maybeSingle();
      return { data: data as { refresh_token?: string | null; access_token?: string | null } | null, error };
    },
    deleteConnection: async () => {
      const { data, error } = await admin
        .from("google_calendar_connections")
        .delete()
        .eq("user_id", userId)
        .select("user_id");
      return { error, deletedCount: data ? data.length : 0 };
    },
    revokeToken: (token) => revokeGoogleToken(token),
    clearOAuthStates: async () => {
      const { error } = await admin
        .from("google_calendar_oauth_states")
        .delete()
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
    }
  });

  if (!result.ok) {
    return NextResponse.json(result, {
      status: 500,
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "private, no-store, max-age=0" }
  });
}
