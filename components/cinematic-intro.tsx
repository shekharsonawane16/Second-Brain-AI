"use client";
import { useCallback, useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";
import { BrandMark } from "./brand-mark";

const TOTAL_MS = 2200;
const REVEAL_MS = 380;
const SESSION_KEY = "sb:intro:seen";

export function CinematicIntro() {
  const [visible, setVisible] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const finish = useCallback(() => {
    setVisible(false);
    setRevealed(false);
    try {
      document.body.style.overflow = "";
      sessionStorage.setItem(SESSION_KEY, "1");
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(SESSION_KEY) === "1") return;
    } catch { /* ignore */ }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      try { sessionStorage.setItem(SESSION_KEY, "1"); } catch { /* ignore */ }
      return;
    }

    setVisible(true);
    document.body.style.overflow = "hidden";
    const revealTimer = window.setTimeout(() => setRevealed(true), REVEAL_MS);
    const endTimer = window.setTimeout(finish, TOTAL_MS);

    return () => {
      window.clearTimeout(revealTimer);
      window.clearTimeout(endTimer);
      document.body.style.overflow = "";
    };
  }, [finish]);

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${BRAND.name} welcome`}
      className="fixed inset-0 z-[95] flex items-center justify-center overflow-hidden bg-[#05040d] text-white"
      onClick={finish}
      style={{
        background:
          "radial-gradient(ellipse at 50% 42%, rgba(91, 33, 182, 0.32) 0%, rgba(9, 8, 28, 0.98) 48%, #04040c 100%)"
      }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-[44%] h-[360px] w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-fuchsia-600/16 blur-[110px]" />
        <div className="absolute left-[42%] top-[52%] h-[240px] w-[240px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500/20 blur-[90px]" />
        <div className="absolute inset-x-0 top-1/2 h-px bg-gradient-to-r from-transparent via-violet-400/20 to-transparent" />
      </div>

      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        <div
          className="transition-all duration-700 ease-out"
          style={{ opacity: revealed ? 1 : 0, transform: revealed ? "scale(1)" : "scale(.9)" }}
        >
          <BrandMark size={112} className="drop-shadow-[0_0_40px_rgba(217,70,239,0.4)]" />
        </div>
        <h1
          className="mt-5 bg-gradient-to-r from-white via-violet-100 to-fuchsia-200 bg-clip-text text-3xl font-bold tracking-[0.16em] text-transparent sm:text-4xl"
          style={{
            opacity: revealed ? 1 : 0,
            transform: revealed ? "translateY(0)" : "translateY(8px)",
            transition: "opacity 650ms ease, transform 650ms ease"
          }}
        >
          {BRAND.name.toUpperCase()}
        </h1>
        <p
          className="mt-2 text-xs tracking-wide text-white/55 sm:text-sm"
          style={{ opacity: revealed ? 1 : 0, transition: "opacity 650ms ease 120ms" }}
        >
          {BRAND.tagline}
        </p>
      </div>

      <button
        type="button"
        onClick={(event) => { event.stopPropagation(); finish(); }}
        className="absolute right-5 top-5 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-medium text-white/65 transition hover:border-white/30 hover:text-white"
      >
        Skip
      </button>
    </div>
  );
}
