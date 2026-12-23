import { NextResponse } from "next/server";
import { getVapidConfig } from "@/lib/push-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const config = getVapidConfig();
  if (!config) {
    console.warn("Push public key unavailable: missing VAPID configuration");
    return NextResponse.json(
      { ok: false, error: "Notifications aren't available right now. Please try again later." },
      { status: 503, headers: NO_STORE }
    );
  }
  return NextResponse.json(
    { ok: true, publicKey: config.publicKey },
    { headers: NO_STORE }
  );
}
