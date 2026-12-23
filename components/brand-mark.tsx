import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

export function BrandMark({
  size = 36,
  className,
  decorative = true
}: {
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <img
        src="/brain.png"
        alt={decorative ? "" : `${BRAND.name} logo`}
        width={size}
        height={size}
        draggable={false}
        className="h-full w-full object-contain drop-shadow-[0_0_14px_rgba(236,72,153,0.24)]"
      />
    </span>
  );
}
