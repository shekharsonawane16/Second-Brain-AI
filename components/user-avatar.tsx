"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export function UserAvatar({
  name,
  src,
  size = 36,
  className
}: {
  name?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initial = (name || "U").trim().slice(0, 1).toUpperCase() || "U";
  const showImage = Boolean(src) && !failed;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-500 to-indigo-500 font-bold text-white ring-1 ring-white/15",
        className
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {showImage ? (
        <img
          src={src || ""}
          alt={name ? `${name} profile picture` : "Profile picture"}
          width={size}
          height={size}
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
