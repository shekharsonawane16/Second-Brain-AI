export const PRODUCTION_APP_URL = "https://second-brain-ai-mindlab.vercel.app";

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized.endsWith(".localhost")
  );
}

export function resolveGoogleSignInRedirectUrl(runtimeOrigin: string): string {
  try {
    const origin = new URL(runtimeOrigin).origin;
    if (isLocalHostname(new URL(origin).hostname)) return `${origin}/login`;
  } catch {
    // Fall through to the canonical production URL for missing/invalid origins.
  }
  return `${PRODUCTION_APP_URL}/login`;
}
