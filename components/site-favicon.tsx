"use client";
import { useEffect, useState } from "react";
import { faviconSrcFor, siteHostname } from "@/lib/favicon";
import { cn } from "@/lib/utils";

export function SiteFavicon({
  url,
  size = 32,
  className
}: {
  url: string;
  size?: number;
  className?: string;
}) {
  const src = faviconSrcFor(url);
  const host = siteHostname(url);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [url]);

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-400/15",
        className
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full bg-white/[0.04] object-contain p-1"
        />
      ) : (
        <span className="text-xs font-bold" style={{ fontSize: Math.max(10, Math.round(size * 0.42)) }}>
          {(host || "?").slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
