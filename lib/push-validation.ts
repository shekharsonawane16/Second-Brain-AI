export const PUSH_ENDPOINT_MIN = 12;
export const PUSH_ENDPOINT_MAX = 2048;
export const PUSH_P256DH_MIN = 20;
export const PUSH_P256DH_MAX = 512;
export const PUSH_AUTH_MIN = 12;
export const PUSH_AUTH_MAX = 256;
export const PUSH_USER_AGENT_MAX = 512;

const ENDPOINT_RE = /^https:\/\/\S+$/;
const KEY_RE = /^[A-Za-z0-9_+/=-]+$/;
const ROTATION_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function isValidPushEndpoint(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= PUSH_ENDPOINT_MIN &&
    value.length <= PUSH_ENDPOINT_MAX &&
    ENDPOINT_RE.test(value)
  );
}

export function isValidPushKey(value: unknown, min: number, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length >= min &&
    value.length <= max &&
    KEY_RE.test(value)
  );
}

export function isValidP256dh(value: unknown): value is string {
  return isValidPushKey(value, PUSH_P256DH_MIN, PUSH_P256DH_MAX);
}

export function isValidAuthSecret(value: unknown): value is string {
  return isValidPushKey(value, PUSH_AUTH_MIN, PUSH_AUTH_MAX);
}

export function isValidRotationToken(value: unknown): value is string {
  return typeof value === "string" && ROTATION_TOKEN_RE.test(value);
}

export function normalizeUserAgent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, PUSH_USER_AGENT_MAX) : null;
}
