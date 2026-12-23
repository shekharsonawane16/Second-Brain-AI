import assert from "node:assert/strict";
import {
  isValidAuthSecret,
  isValidP256dh,
  isValidPushEndpoint,
  isValidRotationToken,
  normalizeUserAgent,
  PUSH_USER_AGENT_MAX
} from "../lib/push-validation.ts";

let pass = 0;
let total = 0;

function test(name, fn) {
  total++;
  try {
    fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    console.log(`FAIL  ${name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

test("accepts HTTPS push endpoints", () => {
  assert.equal(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123"), true);
  assert.equal(isValidPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"), true);
});

test("rejects insecure, whitespace, and empty endpoints", () => {
  assert.equal(isValidPushEndpoint("http://fcm.googleapis.com/fcm/send/abc"), false);
  assert.equal(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc def"), false);
  assert.equal(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc\n"), false);
  assert.equal(isValidPushEndpoint(""), false);
  assert.equal(isValidPushEndpoint(null), false);
});

test("validates p256dh and auth key shapes", () => {
  assert.equal(isValidP256dh("BOrq6V3r9x8y2m1k4n7p0q3s6t9u2v5w8x1y4z7a0b3c6d9e2f5g8h1i4j7k0l3m6n9o2p5q8r1s4t7u"), true);
  assert.equal(isValidP256dh("short"), false);
  assert.equal(isValidP256dh("has space inside the key value"), false);
  assert.equal(isValidAuthSecret("abcdefghijklmnop"), true);
  assert.equal(isValidAuthSecret("short"), false);
  assert.equal(isValidAuthSecret("bad\nvalue_with_newline"), false);
});

test("validates rotation tokens", () => {
  assert.equal(isValidRotationToken("A".repeat(43)), true);
  assert.equal(isValidRotationToken("a_b-C".repeat(20)), true);
  assert.equal(isValidRotationToken("short"), false);
  assert.equal(isValidRotationToken("A".repeat(129)), false);
  assert.equal(isValidRotationToken("A".repeat(42) + "!"), false);
  assert.equal(isValidRotationToken("A".repeat(42) + "="), false);
});

test("normalizes user agents safely", () => {
  assert.equal(normalizeUserAgent("  Android Chrome  "), "Android Chrome");
  assert.equal(normalizeUserAgent("   "), null);
  assert.equal(normalizeUserAgent(123), null);
  assert.equal(normalizeUserAgent("x".repeat(600))?.length, PUSH_USER_AGENT_MAX);
});

console.log(`\n${pass}/${total} push validation tests passed`);
if (pass !== total) process.exit(1);
