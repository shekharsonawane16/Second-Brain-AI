import assert from "node:assert/strict";
import { siteHostname, faviconSrcFor } from "../lib/favicon.ts";
import { isPrivateAddress, findIconCandidates, validatePublicUrl } from "../lib/favicon-server.ts";

const tests = [];
let passed = 0;
const failures = [];

function test(name, fn) {
  tests.push([name, fn]);
}

test("siteHostname strips www and rejects malformed URLs", () => {
  assert.equal(siteHostname("https://www.example.com/path"), "example.com");
  assert.equal(siteHostname("https://docs.example.com/"), "docs.example.com");
  assert.equal(siteHostname("not a url"), "");
});

test("faviconSrcFor builds an encoded same-origin proxy URL for http and https", () => {
  const src = faviconSrcFor("https://www.example.com/a?b=1");
  assert.ok(src);
  assert.ok(src.startsWith("/api/favicon?url="));
  assert.equal(decodeURIComponent(src.slice("/api/favicon?url=".length)), "https://www.example.com/a?b=1");
  assert.ok(faviconSrcFor("http://example.com/"));
});

test("faviconSrcFor rejects unsupported schemes and invalid URLs", () => {
  assert.equal(faviconSrcFor("javascript:alert(1)"), null);
  assert.equal(faviconSrcFor("data:image/png;base64,abc"), null);
  assert.equal(faviconSrcFor("mailto:hi@example.com"), null);
  assert.equal(faviconSrcFor("not a url"), null);
});

test("isPrivateAddress blocks private, loopback, link-local, reserved and malformed IPv4", () => {
  for (const ip of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "not-an-ip",
    ""
  ]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["1.1.1.1", "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("isPrivateAddress blocks IPv6 loopback, private, link-local and mapped private addresses", () => {
  for (const ip of ["::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("findIconCandidates extracts icon links, ignores data/CSS links and adds /favicon.ico", () => {
  const html = [
    '<link rel="icon" href="/favicon-32.png">',
    '<link rel="shortcut icon" href="//cdn.example.com/i.ico">',
    '<link rel="apple-touch-icon" href="data:image/png;base64,abc">',
    '<link rel="stylesheet" href="/app.css">',
    '<link rel="icon" href="https://example.com/favicon-32.png">'
  ].join("");
  const urls = findIconCandidates(html, new URL("https://example.com/articles/1")).map((u) => u.toString());
  assert.deepEqual(urls, [
    "https://example.com/favicon-32.png",
    "https://cdn.example.com/i.ico",
    "https://example.com/favicon.ico"
  ]);
});

test("findIconCandidates recognizes apple-touch-icon-precomposed and matches fallback without duplicating it", () => {
  const html = '<link rel="apple-touch-icon-precomposed" href="/apple.png"><link rel="icon" href="/favicon.ico">';
  const urls = findIconCandidates(html, new URL("https://example.com/")).map((u) => u.toString());
  assert.deepEqual(urls, ["https://example.com/apple.png", "https://example.com/favicon.ico"]);
});

test("findIconCandidates caps the result at five candidates", () => {
  const html = Array.from({ length: 8 }, (_, index) => `<link rel="icon" href="/i${index}.png">`).join("");
  const urls = findIconCandidates(html, new URL("https://example.com/"));
  assert.equal(urls.length, 5);
  assert.equal(urls[4].toString(), "https://example.com/i4.png");
});

test("validatePublicUrl rejects unsafe protocols, credentials, local hosts and private literal IPs", async () => {
  for (const url of [
    "ftp://example.com",
    "file:///etc/passwd",
    "https://user:pass@example.com/",
    "http://localhost/",
    "http://app.localhost/",
    "http://printer.local/",
    "http://metadata.internal/",
    "http://127.0.0.1/",
    "http://10.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "not a url"
  ]) {
    await assert.rejects(() => validatePublicUrl(url), undefined, url);
  }
});

test("validatePublicUrl accepts public http(s) literal addresses", async () => {
  assert.equal((await validatePublicUrl("https://8.8.8.8/")).hostname, "8.8.8.8");
  assert.equal((await validatePublicUrl("http://1.1.1.1/favicon.ico")).protocol, "http:");
});

for (const [name, fn] of tests) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL  ${name}`);
    console.error(error);
  }
}

console.log(`\nFavicon tests: ${passed}/${tests.length} passed`);
if (failures.length) {
  console.error(`Failures:\n${failures.map((name) => `  - ${name}`).join("\n")}`);
  process.exit(1);
}
