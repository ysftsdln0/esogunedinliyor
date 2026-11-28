type DemoBadgeProps = {
  className?: string;
  tone?: "dark" | "light";
  size?: "default" | "stage";
  compact?: boolean;
};

/** Örnek veri kullanılırken her zaman görünen küçük uyarı rozeti. */
export function DemoBadge({
  className = "",
  tone = "dark",
  size = "default",
  compact = false,
}: DemoBadgeProps) {
  const palette =
    tone === "dark"
      ? "bg-ink/85 text-paper ring-paper/15"
      : "bg-paper/90 text-ink ring-ink/15";
  const sizing =
    size === "stage"
      ? "gap-[1.2cqw] px-[2.2cqw] py-[0.7cqw] text-[clamp(8.5px,2.7cqw,11px)] leading-none"
      : "gap-1.5 px-2.5 py-1 text-[11px]";
  const dotSize =
    size === "stage" ? "size-[1.4cqw] min-h-[5px] min-w-[5px]" : "size-1.5";
  return (
    <span
      role="status"
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-semibold tracking-wide ring-1 backdrop-blur ${palette} ${sizing} ${className}`}
    >
      <span className={`relative flex shrink-0 ${dotSize}`}>
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-orange opacity-75" />
        <span className={`relative inline-flex rounded-full bg-orange ${dotSize}`} />
      </span>
      {compact ? "Örnek veri" : "Önizleme · örnek veri"}
    </span>
  );
}
