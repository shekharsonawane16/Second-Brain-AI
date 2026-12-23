"use client";
import { useEffect } from "react";
import { getSupabaseBrowser } from "@/lib/supabase";
import { syncPushSubscription } from "@/lib/push";

export function PwaBoot() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;

    let cancelled = false;
    let syncing = false;
    let authSub: { unsubscribe: () => void } | null = null;

    const runSync = () => {
      if (cancelled || syncing) return;
      syncing = true;
      void syncPushSubscription().finally(() => {
        syncing = false;
      });
    };

    const boot = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        void reg.update().catch(() => {});
      } catch (e) {
        console.warn("service worker registration failed", e);
        return;
      }
      if (cancelled) return;

      runSync();
      const sb = getSupabaseBrowser();
      if (!sb) return;
      const { data } = sb.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
          window.setTimeout(runSync, 0);
        }
      });
      authSub = data.subscription;
    };

    void boot();
    return () => {
      cancelled = true;
      authSub?.unsubscribe();
    };
  }, []);
  return null;
}
