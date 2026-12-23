export interface OAuthCallbackError {
  error: string;
  description?: string;
  code?: string;
}

const OAUTH_ERROR_KEYS = ["error", "error_code", "error_description", "error_uri"] as const;

function paramsFrom(value: string, prefix: "?" | "#"): URLSearchParams {
  return new URLSearchParams(value.startsWith(prefix) ? value.slice(1) : value);
}

export function readOAuthCallbackError(search: string, hash: string): OAuthCallbackError | null {
  const query = paramsFrom(search, "?");
  const fragment = paramsFrom(hash, "#");
  const get = (key: string) => query.get(key) || fragment.get(key) || undefined;
  const error = get("error");
  const description = get("error_description");
  const code = get("error_code");

  if (!error && !description && !code) return null;
  return {
    error: error || code || "oauth_error",
    description,
    code
  };
}

export function stripOAuthCallbackError(search: string, hash: string): { search: string; hash: string } {
  const query = paramsFrom(search, "?");
  const fragment = paramsFrom(hash, "#");
  for (const key of OAUTH_ERROR_KEYS) {
    query.delete(key);
    fragment.delete(key);
  }
  const nextSearch = query.toString();
  const nextHash = fragment.toString();
  return {
    search: nextSearch ? `?${nextSearch}` : "",
    hash: nextHash ? `#${nextHash}` : ""
  };
}

export function describeAuthError(message?: string | null, description?: string | null, code?: string | null): string {
  const raw = [message, description, code].filter(Boolean).join(" ").trim();
  const normalized = raw.toLowerCase();

  if (!raw) return "Authentication failed. Please try again.";
  if (/invalid_client|oauth client was not found/.test(normalized)) {
    return "Google Sign-In is misconfigured: Supabase Authentication is using an invalid Google OAuth Client ID. Use the complete Client ID from the Google OAuth client dedicated to Supabase Sign-In (ending in .apps.googleusercontent.com), not the Google Calendar credentials.";
  }
  if (/unable to exchange external code/.test(normalized)) {
    return "Supabase could not exchange Google's authorization code. Verify that the Google provider's Client Secret matches the dedicated Sign-In Client ID, that the Supabase callback URL is authorized in Google Cloud, then start a new sign-in.";
  }
  if (/redirect_uri_mismatch|redirect url is not allowed|invalid redirect/.test(normalized)) {
    return "Google Sign-In redirect URL is not allowed. Add the Supabase callback URL to Google Cloud and the app login URL to Supabase URL Configuration.";
  }
  if (/provider is not enabled|not enabled/.test(normalized)) {
    return "Google Sign-In is not enabled in Supabase. Enable it under Authentication → Providers → Google.";
  }
  if (/access_denied|user denied|consent/.test(normalized)) {
    return "Google Sign-In was cancelled.";
  }
  if (/email not confirmed|email_not_confirmed/.test(normalized)) {
    return "Confirm your email address before signing in.";
  }
  if (/invalid login credentials/.test(normalized)) {
    return "Incorrect email or password.";
  }
  if (/rate limit|too many requests|over_email_send_rate_limit/.test(normalized)) {
    return "Too many attempts. Wait a moment and try again.";
  }
  if (/failed to fetch|networkerror|network error/.test(normalized)) {
    return "Network error — could not reach the authentication service.";
  }
  return description?.trim() || message?.trim() || "Authentication failed. Please try again.";
}
