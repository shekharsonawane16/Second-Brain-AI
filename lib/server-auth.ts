import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

export interface AuthedUserContext {
  sb: SupabaseClient;
  user: User;
  token: string;
}

export type UserAuthResult =
  | { ok: true; ctx: AuthedUserContext }
  | { ok: false; response: NextResponse };

/** Authenticate an API request using the caller's Supabase bearer token. */
export async function requireUser(req: NextRequest): Promise<UserAuthResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "This feature is temporarily unavailable. Please try again later." },
        { status: 503 }
      )
    };
  }
  const header = req.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 }) };
  }
  const sb = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "Your session has expired. Sign in again." }, { status: 401 })
    };
  }
  return { ok: true, ctx: { sb, user: data.user, token } };
}

/** Server-only Supabase client using the service role key. Never expose this client. */
export function getAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Never let Next.js data cache serve a stale OAuth connection status after connect/disconnect.
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" })
    }
  });
}
