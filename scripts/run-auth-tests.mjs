import assert from "node:assert/strict";
import {
  describeAuthError,
  readOAuthCallbackError,
  stripOAuthCallbackError
} from "../lib/auth-errors.ts";
import { PRODUCTION_APP_URL, resolveGoogleSignInRedirectUrl } from "../lib/app-url.ts";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL  ${name}`);
    console.error(error);
  }
}

test("reads OAuth errors from query parameters", () => {
  assert.deepEqual(
    readOAuthCallbackError("?error=access_denied&error_description=User+cancelled&error_code=123", ""),
    { error: "access_denied", description: "User cancelled", code: "123" }
  );
});

test("reads OAuth errors from hash fragments", () => {
  assert.deepEqual(
    readOAuthCallbackError("", "#error=server_error&error_description=Bad+state&error_code=bad_state"),
    { error: "server_error", description: "Bad state", code: "bad_state" }
  );
});

test("returns null when no OAuth error is present", () => {
  assert.equal(readOAuthCallbackError("?next=%2Fsettings", "#state=abc"), null);
});

test("strips only OAuth error fields from query strings", () => {
  assert.deepEqual(
    stripOAuthCallbackError(
      "?next=%2Fsettings&error=access_denied&error_description=Cancelled&error_code=123&error_uri=https%3A%2F%2Fexample.com",
      ""
    ),
    { search: "?next=%2Fsettings", hash: "" }
  );
});

test("strips OAuth error fields from hash fragments while preserving other state", () => {
  assert.deepEqual(
    stripOAuthCallbackError("", "#error=access_denied&error_code=123&state=keep-me"),
    { search: "", hash: "#state=keep-me" }
  );
});

test("explains an invalid Google OAuth client without blaming Calendar credentials", () => {
  const message = describeAuthError("invalid_client");
  assert.match(message, /invalid Google OAuth Client ID/);
  assert.match(message, /not the Google Calendar credentials/);
  assert.match(message, /apps\.googleusercontent\.com/);
});

test("explains Google's OAuth client not found error", () => {
  const message = describeAuthError("", "Error 401: invalid_client. The OAuth client was not found.");
  assert.match(message, /Supabase Authentication/);
});

test("explains redirect URL configuration errors", () => {
  assert.match(describeAuthError("redirect_uri_mismatch"), /redirect URL is not allowed/i);
});

test("explains disabled Google provider", () => {
  assert.match(describeAuthError("Unsupported provider: provider is not enabled"), /not enabled in Supabase/i);
});

test("explains cancelled Google consent", () => {
  assert.match(describeAuthError("access_denied"), /cancelled/i);
});

test("explains unconfirmed email", () => {
  assert.match(describeAuthError("Email not confirmed"), /Confirm your email/i);
});

test("explains invalid email/password credentials", () => {
  assert.equal(describeAuthError("Invalid login credentials"), "Incorrect email or password.");
});

test("explains rate limiting", () => {
  assert.match(describeAuthError("Request rate limit reached"), /Too many attempts/i);
});

test("explains network errors", () => {
  assert.match(describeAuthError("TypeError: Failed to fetch"), /Network error/i);
});

test("explains a Google authorization-code exchange failure", () => {
  const message = describeAuthError(
    "server_error",
    "Unable to exchange external code",
    "unexpected_failure"
  );
  assert.match(message, /could not exchange Google's authorization code/i);
  assert.match(message, /Client Secret matches the dedicated Sign-In Client ID/);
  assert.match(message, /start a new sign-in/);
});

test("production Google sign-in always redirects to the canonical production login URL", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl(PRODUCTION_APP_URL),
    `${PRODUCTION_APP_URL}/login`
  );
});

test("production sign-in normalizes trailing paths and slashes", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl("https://second-brain-ai-mindlab.vercel.app/settings?tab=auth"),
    "https://second-brain-ai-mindlab.vercel.app/login"
  );
});

test("preview and non-local deployments redirect to canonical production", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl("https://taskflow-preview-123.vercel.app"),
    "https://second-brain-ai-mindlab.vercel.app/login"
  );
  assert.equal(
    resolveGoogleSignInRedirectUrl("http://second-brain-ai-mindlab.vercel.app"),
    "https://second-brain-ai-mindlab.vercel.app/login"
  );
});

test("local development keeps using localhost:3000", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl("http://localhost:3000"),
    "http://localhost:3000/login"
  );
});

test("local development keeps its origin for loopback variants", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl("http://127.0.0.1:3000"),
    "http://127.0.0.1:3000/login"
  );
  assert.equal(
    resolveGoogleSignInRedirectUrl("http://app.localhost:3000"),
    "http://app.localhost:3000/login"
  );
});

test("missing or invalid runtime origins fail closed to production", () => {
  assert.equal(
    resolveGoogleSignInRedirectUrl(""),
    "https://second-brain-ai-mindlab.vercel.app/login"
  );
  assert.equal(
    resolveGoogleSignInRedirectUrl("not-a-url"),
    "https://second-brain-ai-mindlab.vercel.app/login"
  );
});

test("falls back to the server description before the raw message", () => {
  assert.equal(
    describeAuthError("unexpected_failure", "Something specific went wrong"),
    "Something specific went wrong"
  );
});

test("uses the raw message and then a generic fallback", () => {
  assert.equal(describeAuthError("Some other auth failure"), "Some other auth failure");
  assert.match(describeAuthError(""), /Authentication failed/i);
});

if (failures.length) {
  console.error(`\nAuth tests failed: ${failures.length}`);
  process.exit(1);
}

console.log(`\n${passed} auth tests passed.`);
