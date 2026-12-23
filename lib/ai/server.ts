import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { AiNotConfiguredError, AiRequestError, AiValidationError, type AiMeta } from "./provider";
import { getAiConfig } from "./config";
import { nowISO, uid } from "@/lib/utils";

export class DatabaseMigrationError extends Error {
  code = "AI_TABLES_MISSING";
}

export interface AuthedContext {
  sb: SupabaseClient;
  user: User;
  token: string;
}

export type AuthResult =
  | { ok: true; ctx: AuthedContext }
  | { ok: false; response: NextResponse };

export async function requireAiUser(req: NextRequest): Promise<AuthResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "AI features are currently unavailable. Please try again shortly." },
        { status: 503 }
      )
    };
  }
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Sign in to use AI features." }, { status: 401 }) };
  }
  const sb = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Your session has expired. Sign in again." }, { status: 401 }) };
  }
  return { ok: true, ctx: { sb, user: data.user, token } };
}

export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    ["42P01", "PGRST205", "42703", "PGRST204"].includes(error.code || "") ||
    /relation .* does not exist|column .* does not exist|could not find the table/i.test(error.message || "")
  );
}

export async function enforceRateLimit(sb: SupabaseClient, userId: string): Promise<void> {
  const cfg = getAiConfig();
  const now = Date.now();
  const minuteAgo = new Date(now - 60_000).toISOString();
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const [minute, day] = await Promise.all([
    sb.from("ai_usage_logs").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", minuteAgo),
    sb.from("ai_usage_logs").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", dayAgo)
  ]);
  if (minute.error || day.error) {
    if (isMissingTable(minute.error) || isMissingTable(day.error)) {
      throw new DatabaseMigrationError("Run the Prompt 3 AI migration before using AI features.");
    }
    throw new AiRequestError(minute.error?.message || day.error?.message || "Could not check AI usage limits.");
  }
  if ((minute.count || 0) >= cfg.ratePerMinute) {
    throw new AiRequestError(`AI rate limit reached (${cfg.ratePerMinute} requests per minute). Try again shortly.`, 429, "AI_RATE_LIMITED");
  }
  if ((day.count || 0) >= cfg.ratePerDay) {
    throw new AiRequestError(`Daily AI limit reached (${cfg.ratePerDay} requests).`, 429, "AI_DAILY_LIMIT");
  }
}

export async function logAiUsage(
  sb: SupabaseClient,
  userId: string,
  operation: string,
  meta: AiMeta | null,
  status: "success" | "error" | "rate_limited" = "success",
  error?: string
): Promise<void> {
  const { error: insertError } = await sb.from("ai_usage_logs").insert({
    id: uid("aiusage"),
    user_id: userId,
    operation,
    provider: meta?.provider || null,
    model: meta?.model || null,
    input_tokens: meta?.inputTokens || 0,
    output_tokens: meta?.outputTokens || 0,
    latency_ms: meta?.latencyMs || 0,
    status,
    error: error ? error.slice(0, 1000) : null,
    created_at: nowISO()
  });
  if (insertError) console.warn("[ai] usage log failed", insertError.message);
}

export function aiErrorResponse(error: unknown): NextResponse {
  if (error instanceof DatabaseMigrationError) {
    console.error("[ai] database setup error", error.message);
    return NextResponse.json(
      { ok: false, error: "AI features are temporarily unavailable. Please try again later.", code: error.code },
      { status: 503 }
    );
  }
  if (error instanceof AiNotConfiguredError) {
    console.error("[ai] service not ready", error.message);
    return NextResponse.json(
      { ok: false, error: "AI features are temporarily unavailable. Your content is safe and saved.", code: "AI_UNAVAILABLE" },
      { status: 503 }
    );
  }
  if (error instanceof AiValidationError) {
    return NextResponse.json(
      { ok: false, error: "The AI returned an invalid result. Nothing was saved; please retry.", code: error.code },
      { status: 502 }
    );
  }
  if (error instanceof AiRequestError) {
    console.warn("[ai] request error", error.code, error.status, error.message);
    const status = Math.min(599, Math.max(400, error.status));
    const safeMessages: Record<string, string> = {
      AI_BAD_URL: "Enter a valid public web address.",
      AI_BLOCKED_URL: "That address cannot be imported for security reasons.",
      AI_URL_FETCH: "That page could not be reached. Check the link and try again.",
      AI_URL_TYPE: "Only public web pages and plain-text links can be imported.",
      AI_URL_SIZE: "That page is too large to import (5 MB maximum).",
      AI_FILE_SIZE: "That file is larger than the 25 MB upload limit.",
      AI_FILE_TYPE: "That file type is not supported. Upload a PDF, DOCX, text, image or audio file.",
      AI_FILE_READ: "The file could not be read. Please upload it again.",
      AI_NO_READABLE_TEXT: "No readable text was found in that file. Try a clearer scan or upload images instead.",
      AI_PDF_OCR_SIZE: "This scanned PDF is too large. Split it into smaller files (18 MB maximum).",
      AI_RATE_LIMITED: "You're sending requests too quickly. Wait a moment and try again.",
      AI_DAILY_LIMIT: "You've reached today's AI usage limit. Try again tomorrow."
    };
    const safe = error.code ? safeMessages[error.code] : undefined;
    const fallback = status === 429
      ? "You're sending requests too quickly. Wait a moment and try again."
      : status >= 500
        ? "AI features are temporarily unavailable. Your content is safe; please try again."
        : "That request could not be completed. Check the input and try again.";
    return NextResponse.json({ ok: false, error: safe || fallback, code: error.code || "AI_REQUEST_FAILED" }, { status });
  }
  console.error("[ai]", error);
  return NextResponse.json(
    { ok: false, error: "AI features are temporarily unavailable. Your content is safe; please try again." },
    { status: 500 }
  );
}

export function parseBoolean(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}
