import { NextRequest, NextResponse } from "next/server";
import { isMissingTable, requireAiUser } from "@/lib/ai/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAiUser(req);
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.ctx.sb
    .from("ai_conversations")
    .select("id, title, created_at, updated_at")
    .eq("user_id", auth.ctx.user.id)
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) {
    if (isMissingTable(error)) {
      return NextResponse.json({ ok: false, error: "AI features aren't available right now. Please try again later.", code: "AI_TABLES_MISSING" }, { status: 503 });
    }
    console.error("AI conversations load failed", error);
    return NextResponse.json({ ok: false, error: "Couldn't load your conversations. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, conversations: data || [] });
}
