import assert from "node:assert/strict";
import {
  AVATAR_MAX_BYTES,
  avatarObjectPath,
  detectAvatarMime,
  validateAvatarFile
} from "../lib/avatar.ts";

const tests = [];
let passed = 0;
const failures = [];

function test(name, fn) {
  tests.push([name, fn]);
}

function bytes(...values) {
  return new Uint8Array(values);
}

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50);

test("detects JPEG, PNG and WebP from file signatures", () => {
  assert.equal(detectAvatarMime(JPEG), "image/jpeg");
  assert.equal(detectAvatarMime(PNG), "image/png");
  assert.equal(detectAvatarMime(WEBP), "image/webp");
  assert.equal(detectAvatarMime(new TextEncoder().encode("not an image")), null);
  assert.equal(detectAvatarMime(new Uint8Array()), null);
});

test("accepts valid avatar types and file sizes", () => {
  assert.deepEqual(validateAvatarFile({ name: "me.jpg", type: "image/jpeg", size: 100 }, JPEG), { ok: true, mime: "image/jpeg", ext: "jpg" });
  assert.deepEqual(validateAvatarFile({ name: "me.png", type: "image/png", size: 100 }, PNG), { ok: true, mime: "image/png", ext: "png" });
  assert.deepEqual(validateAvatarFile({ name: "me.webp", type: "image/webp", size: AVATAR_MAX_BYTES }, WEBP), { ok: true, mime: "image/webp", ext: "webp" });
});

test("repairs the common image/jpg browser alias", () => {
  assert.deepEqual(validateAvatarFile({ name: "me.jpeg", type: "image/jpg", size: 50 }, JPEG), { ok: true, mime: "image/jpeg", ext: "jpg" });
});

test("infers MIME from the filename when the browser sends empty or octet-stream", () => {
  assert.equal(validateAvatarFile({ name: "me.jpg", type: "", size: 50 }, JPEG).ok, true);
  assert.equal(validateAvatarFile({ name: "me.png", type: "application/octet-stream", size: 50 }, PNG).ok, true);
  assert.equal(validateAvatarFile({ name: "me.webp", type: undefined, size: 50 }, WEBP).ok, true);
});

test("rejects unsupported types, empty files and oversized images", () => {
  assert.match(validateAvatarFile({ name: "me.gif", type: "image/gif", size: 50 }, JPEG).error, /JPG, PNG or WebP/);
  assert.match(validateAvatarFile({ name: "me.jpg", type: "image/jpeg", size: 0 }, new Uint8Array()).error, /empty/i);
  assert.match(validateAvatarFile({ name: "me.jpg", type: "image/jpeg", size: AVATAR_MAX_BYTES + 1 }, JPEG).error, /2 MB/);
});

test("rejects disguised files and mismatched MIME or extension", () => {
  assert.match(validateAvatarFile({ name: "me.jpg", type: "image/jpeg", size: 50 }, new TextEncoder().encode("<svg></svg>")).error, /valid JPG, PNG or WebP/);
  assert.match(validateAvatarFile({ name: "me.jpg", type: "image/jpeg", size: 50 }, PNG).error, /damaged or mislabeled/);
  assert.match(validateAvatarFile({ name: "me.jpg", type: "image/png", size: 50 }, JPEG).error, /damaged or mislabeled/);
  assert.match(validateAvatarFile({ name: "me.png", type: "", size: 50 }, JPEG).error, /damaged or mislabeled/);
});

test("rejects unknown extensions when MIME is missing", () => {
  assert.match(validateAvatarFile({ name: "avatar", type: "", size: 50 }, JPEG).error, /JPG, PNG or WebP/);
  assert.match(validateAvatarFile({ name: "avatar.bmp", type: "", size: 50 }, JPEG).error, /JPG, PNG or WebP/);
});

test("builds per-user, timestamped object paths with normalized extensions", () => {
  assert.equal(avatarObjectPath("user-1", "image/jpeg", 12345), "user-1/avatar-12345.jpg");
  assert.equal(avatarObjectPath("user-1", "image/jpg", 12345), "user-1/avatar-12345.jpg");
  assert.equal(avatarObjectPath("user-1", "image/png", 99), "user-1/avatar-99.png");
  assert.equal(avatarObjectPath("user-1", "image/webp", 99), "user-1/avatar-99.webp");
  assert.equal(avatarObjectPath("user-1", "unknown", 7), "user-1/avatar-7.jpg");
});

test("handles ArrayBuffer inputs", () => {
  assert.equal(validateAvatarFile({ name: "me.png", type: "image/png", size: 8 }, PNG.buffer).ok, true);
});

for (const [name, fn] of tests) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push([name, error]);
    console.error(`FAIL  ${name}`);
    console.error(error);
  }
}

console.log(`\nAvatar tests: ${passed}/${tests.length} passed`);
if (failures.length) process.exit(1);
