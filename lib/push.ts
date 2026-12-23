import { getSupabaseBrowser } from "./supabase";
import {
  isValidAuthSecret,
  isValidP256dh,
  isValidPushEndpoint,
  isValidRotationToken,
  normalizeUserAgent
} from "./push-validation";

export type PushState = "unsupported" | "denied" | "off" | "on" | "needs-install" | "error";

const PUSH_TOKEN_DB = "second-brain-push";
const PUSH_TOKEN_STORE = "rotate-tokens";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

function isIosNotInstalled(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

function decodeVapidKey(base64String: string): Uint8Array | null {
  try {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function generateRotationToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function openTokenDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    const req = indexedDB.open(PUSH_TOKEN_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PUSH_TOKEN_STORE)) {
        db.createObjectStore(PUSH_TOKEN_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open token storage."));
  });
}

async function getStoredToken(endpoint: string): Promise<string | null> {
  try {
    const db = await openTokenDb();
    try {
      const raw = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(PUSH_TOKEN_STORE, "readonly");
        const req = tx.objectStore(PUSH_TOKEN_STORE).get(endpoint);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("Could not read token."));
      });
      return isValidRotationToken(raw) ? raw : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function putStoredToken(endpoint: string, token: string): Promise<void> {
  try {
    const db = await openTokenDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PUSH_TOKEN_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Could not store token."));
        tx.onabort = () => reject(tx.error || new Error("Token storage was aborted."));
        tx.objectStore(PUSH_TOKEN_STORE).put(token, endpoint);
      });
    } finally {
      db.close();
    }
  } catch {
    /* Rotation support is best-effort; registration still works without local token storage. */
  }
}

async function deleteStoredToken(endpoint: string): Promise<void> {
  try {
    const db = await openTokenDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PUSH_TOKEN_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Could not delete token."));
        tx.onabort = () => reject(tx.error || new Error("Token deletion was aborted."));
        tx.objectStore(PUSH_TOKEN_STORE).delete(endpoint);
      });
    } finally {
      db.close();
    }
  } catch {
    /* ignore */
  }
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  try {
    return await navigator.serviceWorker.register("/sw.js");
  } catch {
    return null;
  }
}

async function fetchVapidPublicKey(): Promise<{ key: string } | { error: string }> {
  try {
    const res = await fetch("/api/push/public-key", {
      cache: "no-store",
      credentials: "same-origin"
    });
    const json = (await res.json().catch(() => null)) as { publicKey?: unknown; error?: unknown } | null;
    if (res.ok && typeof json?.publicKey === "string" && json.publicKey.trim()) {
      return { key: json.publicKey.trim() };
    }
    const message =
      typeof json?.error === "string" && json.error
        ? json.error
        : "Notifications aren't available right now. Please try again later.";
    return { error: message };
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
}

function subscriptionMatchesKey(sub: PushSubscription, keyBytes: Uint8Array): boolean {
  const current = sub.options.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  if (bytes.length !== keyBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < bytes.length; i++) diff |= bytes[i] ^ keyBytes[i];
  return diff === 0;
}

async function ensureSubscription(
  reg: ServiceWorkerRegistration,
  keyBytes: Uint8Array
): Promise<PushSubscription> {
  let sub = await reg.pushManager.getSubscription();
  if (sub && !subscriptionMatchesKey(sub, keyBytes)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes
    });
  }
  return sub;
}

function mapPushDbError(error: { code?: string; message?: string }): string {
  if (error.code === "PGRST202" || error.code === "42883") {
    return "Notifications aren't available right now. Please try again later.";
  }
  if (error.code === "42P01" || error.code === "PGRST205") {
    return "Notifications aren't available right now. Please try again later.";
  }
  if (error.code === "42501" || /Authentication required/i.test(error.message || "")) {
    return "Your session expired. Sign in again, then enable notifications.";
  }
  if (error.code === "22023") {
    return "This browser returned an invalid push subscription. Turn notifications off and try again.";
  }
  return "Could not save this device for push notifications. Try again.";
}

type RegisterResult = { ok: true } | { ok: false; error: string };

async function registerPushRow(sb: NonNullable<ReturnType<typeof getSupabaseBrowser>>, sub: PushSubscription): Promise<RegisterResult> {
  const json = sub.toJSON();
  if (
    !isValidPushEndpoint(json.endpoint) ||
    !json.keys ||
    !isValidP256dh(json.keys.p256dh) ||
    !isValidAuthSecret(json.keys.auth)
  ) {
    return { ok: false, error: "This browser returned an incomplete subscription. Turn notifications off, then try again." };
  }

  let token: string;
  let tokenHash: string;
  try {
    token = (await getStoredToken(json.endpoint)) || generateRotationToken();
    tokenHash = await sha256Hex(token);
  } catch {
    return { ok: false, error: "This browser cannot create a secure push registration. Try again on HTTPS." };
  }

  const { error } = await sb.rpc("register_push_subscription", {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys.p256dh,
    p_auth: json.keys.auth,
    p_user_agent: normalizeUserAgent(navigator.userAgent),
    p_rotate_token_hash: tokenHash
  });
  if (error) return { ok: false, error: mapPushDbError(error) };

  await putStoredToken(json.endpoint, token);
  return { ok: true };
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (isIosNotInstalled()) return "needs-install";
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) return "on";
  } catch {
    /* ignore */
  }
  return "off";
}

export async function enablePush(): Promise<{ state: PushState; error?: string }> {
  if (!pushSupported()) return { state: "unsupported", error: "This browser does not support push notifications." };
  if (isIosNotInstalled()) {
    return { state: "needs-install", error: "On iPhone, first add Second Brain AI to your Home Screen, then enable notifications." };
  }

  const sb = getSupabaseBrowser();
  if (!sb) return { state: "error", error: "Sign in to a synced workspace to enable notifications." };
  const { data: sessionData, error: sessionError } = await sb.auth.getSession();
  if (sessionError) return { state: "error", error: "Could not verify your session. Sign in again." };
  if (!sessionData.session?.user) return { state: "error", error: "Sign in again to enable notifications." };

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return { state: "error", error: "Could not request notification permission. Try again." };
  }
  if (permission !== "granted") {
    return {
      state: permission === "denied" ? "denied" : "off",
      error:
        permission === "denied"
          ? "Notifications are blocked for this site. Click the lock/settings icon at the left of the address bar → Notifications → Allow, then reload the page."
          : "The permission prompt was dismissed or hidden. Click Enable again and choose Allow when the browser asks."
    };
  }

  const keyResult = await fetchVapidPublicKey();
  if ("error" in keyResult) return { state: "error", error: keyResult.error };
  const keyBytes = decodeVapidKey(keyResult.key);
  if (!keyBytes) return { state: "error", error: "Notifications aren't available right now. Please try again later." };

  const reg = await getRegistration();
  if (!reg) return { state: "error", error: "Notifications aren't supported here. Try a different browser or reload the page." };
  await navigator.serviceWorker.ready;

  let sub: PushSubscription;
  try {
    sub = await ensureSubscription(reg, keyBytes);
  } catch (e) {
    console.warn("push subscribe failed", e);
    return { state: "error", error: "Could not turn on notifications on this device. Check browser settings and try again." };
  }

  const result = await registerPushRow(sb, sub);
  if (!result.ok) return { state: "error", error: result.error };
  return { state: "on" };
}

export async function syncPushSubscription(): Promise<{ state: PushState; error?: string }> {
  if (!pushSupported()) return { state: "unsupported" };
  if (isIosNotInstalled()) return { state: "needs-install" };
  if (Notification.permission === "denied") return { state: "denied" };
  if (Notification.permission !== "granted") return { state: "off" };

  const sb = getSupabaseBrowser();
  if (!sb) return { state: "off" };
  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session?.user) return { state: "off" };

  let reg: ServiceWorkerRegistration | null = null;
  try {
    reg = await getRegistration();
  } catch {
    return { state: "off" };
  }
  if (!reg) return { state: "off" };

  let sub = await reg.pushManager.getSubscription().catch(() => null);
  if (!sub) return { state: "off" };

  const keyResult = await fetchVapidPublicKey();
  if ("error" in keyResult) return { state: "error", error: keyResult.error };
  const keyBytes = decodeVapidKey(keyResult.key);
  if (!keyBytes) return { state: "error", error: "Notifications aren't available right now. Please try again later." };

  let activeSub = sub;
  if (!subscriptionMatchesKey(sub, keyBytes)) {
    try {
      await sub.unsubscribe();
      activeSub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes
      });
    } catch (e) {
      console.warn("push subscription refresh failed", e);
      return { state: "error", error: "Could not refresh notifications on this device. Turn them off and on again." };
    }
  }

  const result = await registerPushRow(sb, activeSub);
  if (!result.ok) return { state: "error", error: result.error };
  return { state: "on" };
}

export async function disablePush(): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabaseBrowser();
  try {
    const reg = await getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return { ok: true };

    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await deleteStoredToken(endpoint);

    if (sb) {
      const { error } = await sb.from("push_subscriptions").delete().eq("endpoint", endpoint);
      if (error) {
        return {
          ok: false,
          error: "This device was unsubscribed, but we couldn't update your account. Reload and try turning notifications off again."
        };
      }
    }
    return { ok: true };
  } catch (e) {
    console.warn("disable push failed", e);
    return { ok: false, error: "Could not turn off notifications. Reload the page and try again." };
  }
}

export async function sendTestPush(): Promise<{ ok: boolean; error?: string; warning?: string }> {
  const sb = getSupabaseBrowser();
  if (!sb) return { ok: false, error: "Sign in to a synced workspace to send test notifications." };
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "Sign in again to test notifications." };
  try {
    const res = await fetch("/api/push/test", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; sent?: number; warning?: string };
    if (!res.ok || !json.ok) return { ok: false, error: json.error || "Could not send a test notification. Please try again." };
    if (!json.sent) return { ok: false, error: "No device is subscribed yet — enable notifications first." };
    return { ok: true, warning: json.warning };
  } catch (e) {
    console.warn("test push failed", e);
    return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
  }
}
