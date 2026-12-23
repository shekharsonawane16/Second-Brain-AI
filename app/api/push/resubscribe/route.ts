import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { getAdminClient } from "@/lib/server-auth";
import {
  isValidAuthSecret,
  isValidP256dh,
  isValidPushEndpoint,
  isValidRotationToken,
  normalizeUserAgent
} from "@/lib/push-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 8192;

type ResubscribeBody = {
  oldEndpoint?: unknown;
  token?: unknown;
  endpoint?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown } | null;
  userAgent?: unknown;
};

function fail(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return fail("Request body is too large.", 413);
  }

  let body: ResubscribeBody | null = null;
  try {
    body = (await req.json()) as ResubscribeBody;
  } catch {
    return fail("Invalid request body.", 400);
  }
  if (!body || typeof body !== "object") return fail("Invalid request body.", 400);

  const oldEndpoint = body.oldEndpoint;
  const newEndpoint = body.endpoint;
  const token = body.token;
  const keys = body.keys && typeof body.keys === "object" ? body.keys : null;
  if (
    !isValidPushEndpoint(oldEndpoint) ||
    !isValidPushEndpoint(newEndpoint) ||
    !isValidRotationToken(token) ||
    !keys ||
    !isValidP256dh(keys.p256dh) ||
    !isValidAuthSecret(keys.auth)
  ) {
    return fail("Invalid subscription rotation payload.", 400);
  }

  const admin = getAdminClient();
  if (!admin) {
    console.warn("Push resubscribe unavailable: missing admin client");
    return fail("Notifications aren't available right now. Please try again later.", 503);
  }

  const { data: row, error } = await admin
    .from("push_subscriptions")
    .select("id, rotate_token_hash")
    .eq("endpoint", oldEndpoint)
    .maybeSingle();

  if (error) {
    console.warn("Push resubscribe lookup failed", error);
    return fail("Notifications aren't available right now. Please try again later.", 500);
  }
  if (!row) return fail("This notification subscription was not found.", 404);

  const storedHash = typeof row.rotate_token_hash === "string" ? row.rotate_token_hash : "";
  if (!/^[0-9a-f]{64}$/.test(storedHash)) return fail("Subscription is not eligible for rotation.", 403);

  const actualHash = createHash("sha256").update(token).digest("hex");
  const expected = Buffer.from(storedHash, "hex");
  const actual = Buffer.from(actualHash, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return fail("Subscription rotation is not authorized.", 403);
  }

  const { error: updateError } = await admin
    .from("push_subscriptions")
    .update({
      endpoint: newEndpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      user_agent: normalizeUserAgent(body.userAgent),
      last_seen: new Date().toISOString()
    })
    .eq("id", row.id);

  if (updateError) {
    if (updateError.code === "23505") return fail("This subscription is already registered.", 409);
    return fail("Could not update this subscription.", 500);
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
