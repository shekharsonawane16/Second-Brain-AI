import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/server-auth";
import { isEmailConfigured, sendTestEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!isEmailConfigured()) {
    console.warn("Test email unavailable: missing email configuration");
    return NextResponse.json(
      { ok: false, error: "Email reminders aren't available right now. Please try again later." },
      { status: 503 }
    );
  }

  const { user, sb } = auth.ctx;
  let to = user.email || null;
  let displayName: string | undefined;
  if (!to) {
    const { data: profile } = await sb.from("profiles").select("email, display_name").eq("id", user.id).maybeSingle();
    to = (profile?.email as string | null) || null;
    displayName = (profile?.display_name as string | null) || undefined;
  } else {
    const { data: profile } = await sb.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
    displayName = (profile?.display_name as string | null) || undefined;
  }

  if (!to) {
    return NextResponse.json({ ok: false, error: "No email address is registered on your account." }, { status: 400 });
  }

  try {
    await sendTestEmail(to, displayName);
    return NextResponse.json({ ok: true, sent: true, to });
  } catch (e) {
    console.error("Test email send failed", e);
    return NextResponse.json(
      { ok: false, error: "Couldn't send the test email. Please try again." },
      { status: 502 }
    );
  }
}
