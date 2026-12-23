import { NextRequest, NextResponse } from "next/server";
import { resolveFavicon } from "@/lib/favicon-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const target = request.nextUrl.searchParams.get("url") || "";
  if (!target) {
    return NextResponse.json({ ok: false, error: "Missing url." }, { status: 400 });
  }
  try {
    const icon = await resolveFavicon(target);
    if (!icon) {
      return new NextResponse(null, {
        status: 204,
        headers: { "Cache-Control": "public, max-age=86400" }
      });
    }
    return new NextResponse(icon.buffer, {
      status: 200,
      headers: {
        "Content-Type": icon.contentType,
        "Content-Length": String(icon.buffer.byteLength),
        "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin"
      }
    });
  } catch (error) {
    console.warn("favicon resolve failed", error instanceof Error ? error.message : error);
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "public, max-age=300" }
    });
  }
}
