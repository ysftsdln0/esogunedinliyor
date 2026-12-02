type DemoBadgeProps = {
  className?: string;
  size?: "default" | "stage";
  compact?: boolean;
};

/** Örnek veri kullanılırken sessiz, küçük metin göstergesi. */
export function DemoBadge({
  className = "",
  size = "default",
  compact = false,
}: DemoBadgeProps) {
  const sizing =
    size === "stage"
      ? "gap-[1.2cqw] text-[clamp(9px,2.8cqw,12px)] leading-none"
      : "gap-1.5 text-xs leading-4";
  const dotSize =
    size === "stage" ? "size-[1.4cqw] min-h-[5px] min-w-[5px]" : "size-1.5";

  return (
    <span
      role="status"
      className={`inline-flex shrink-0 items-center whitespace-nowrap font-normal opacity-75 ${sizing} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block shrink-0 rounded-full bg-current opacity-80 ${dotSize}`}
      />
      {compact ? "Örnek veri" : "Önizleme · örnek veri"}
    </span>
  );
}
