import { lookup } from "node:dns/promises";
import net from "node:net";

const MAX_HTML_BYTES = 400_000;
const MAX_ICON_BYTES = 512_000;
const FETCH_TIMEOUT_MS = 6_000;
const MAX_REDIRECTS = 5;

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split("%")[0];
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    if (net.isIP(mapped) === 4) return isPrivateIPv4(mapped);
    if (/^[0-9a-f]{1,4}(:[0-9a-f]{1,4})?$/.test(mapped)) {
      const [high = 0, low = 0] = mapped.split(":").map((group) => parseInt(group, 16));
      const ipv4 = [(high >> 8) & 255, high & 255, (low >> 8) & 255, low & 255].join(".");
      return isPrivateIPv4(ipv4);
    }
  }
  return (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff")
  );
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isPrivateIPv4(address);
  if (family === 6) return isPrivateIPv6(address);
  return true;
}

/** Validate a public http(s) URL and verify every resolved address is public. */
export async function validatePublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Unsupported protocol");
  if (url.username || url.password) throw new Error("Credentials in URLs are not allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Private host");
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("Private address");
    return url;
  }
  const resolved = await lookup(host, { all: true, verbatim: true });
  if (!resolved.length || resolved.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Private address");
  }
  return url;
}

async function fetchLimited(url: URL, maxBytes: number): Promise<{ response: Response; finalUrl: URL; buffer: Buffer }> {
  let current = url;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; SecondBrainAI/1.0; +favicon-resolver)",
          accept: "text/html,image/*;q=0.9,*/*;q=0.5"
        },
        cache: "no-store"
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirect === MAX_REDIRECTS) throw new Error("Too many redirects");
      current = await validatePublicUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) throw new Error(`Upstream returned ${response.status}`);
    const length = Number(response.headers.get("content-length") || 0);
    if (length && length > maxBytes) throw new Error("Response too large");
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw new Error("Response too large");
    return { response, finalUrl: current, buffer };
  }
  throw new Error("Too many redirects");
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag))) {
    attrs[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4] ?? "").trim();
  }
  return attrs;
}

export function findIconCandidates(html: string, pageUrl: URL): URL[] {
  const found: URL[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel || "").toLowerCase();
    if (!/(^|\s)(shortcut\s+icon|icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/i.test(rel)) continue;
    const href = attrs.href;
    if (!href || /^data:/i.test(href)) continue;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      if (!found.some((item) => item.toString() === resolved.toString())) found.push(resolved);
    } catch { /* ignore malformed href */ }
  }
  const fallback = new URL("/favicon.ico", pageUrl);
  if (!found.some((item) => item.toString() === fallback.toString())) found.push(fallback);
  return found.slice(0, 5);
}

export async function resolveFavicon(rawUrl: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  const pageUrl = await validatePublicUrl(rawUrl);
  let candidates: URL[] = [];
  try {
    const page = await fetchLimited(pageUrl, MAX_HTML_BYTES);
    const contentType = page.response.headers.get("content-type") || "";
    if (/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      candidates = findIconCandidates(page.buffer.toString("utf8"), page.finalUrl);
    } else {
      candidates = [new URL("/favicon.ico", page.finalUrl)];
    }
  } catch {
    candidates = [new URL("/favicon.ico", pageUrl)];
  }

  for (const candidate of candidates) {
    try {
      const icon = await fetchLimited(candidate, MAX_ICON_BYTES);
      const type = (icon.response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!type.startsWith("image/")) continue;
      return { buffer: icon.buffer, contentType: type };
    } catch { /* try the next candidate */ }
  }
  return null;
}
