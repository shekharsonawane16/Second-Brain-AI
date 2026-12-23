import { NextRequest, NextResponse } from "next/server";
import webpush from "web-push";
import { getAdminClient, requireUser } from "@/lib/server-auth";
import { configureWebPush } from "@/lib/push-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SubRow = { id: string; endpoint: string; p256dh: string; auth: string };

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!configureWebPush()) {
    console.warn("Test push unavailable: missing VAPID configuration");
    return NextResponse.json(
      { ok: false, error: "Notifications aren't available right now. Please try again later." },
      { status: 500 }
    );
  }

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Test push unavailable: missing admin client");
    return NextResponse.json({ ok: false, error: "Notifications aren't available right now. Please try again later." }, { status: 503 });
  }

  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", auth.ctx.user.id);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      console.warn("Test push unavailable: push tables missing", error.message);
      return NextResponse.json(
        { ok: false, error: "Notifications aren't available right now. Please try again later." },
        { status: 503 }
      );
    }
    console.error("Test push device load failed", error);
    return NextResponse.json({ ok: false, error: "Could not load this account's devices. Please try again." }, { status: 500 });
  }

  const subs = (data || []) as SubRow[];
  if (!subs.length) {
    return NextResponse.json(
      { ok: false, error: "No device is subscribed yet — enable notifications first.", sent: 0 },
      { status: 200 }
    );
  }

  const payload = JSON.stringify({
    title: "Second Brain AI notifications are on",
    body: "You'll get deadline reminders and daily summaries at 6:00 AM, 12:00 PM and 6:00 PM.",
    url: "/my-day",
    tag: "second-brain-ai-test"
  });

  let sent = 0;
  const dead: string[] = [];
  const reasons: string[] = [];
  await Promise.allSettled(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: 300, urgency: "high" }
        );
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        const msg = (e as Error).message || "unknown";
        if (status === 404 || status === 410) dead.push(s.id);
        console.warn("test push failed", status, msg.slice(0, 120));
        reasons.push(`${status || "ERR"}: ${msg.slice(0, 120)}`);
      }
    })
  );

  let removed = 0;
  if (dead.length) {
    const { data: deleted, error: deleteError } = await admin
      .from("push_subscriptions")
      .delete()
      .in("id", dead)
      .select("id");
    if (deleteError) {
      console.warn("test push cleanup failed", deleteError.code || "unknown");
    } else {
      removed = deleted?.length || 0;
    }
  }

  const failed = reasons.length;
  if (sent === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "We couldn't deliver a notification to your devices. Check that notifications are allowed, then try again.",
        sent,
        failed,
        removed
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    sent,
    failed,
    removed,
    warning: failed ? `${failed} of ${sent + failed} deliveries failed.` : undefined
  });
}
