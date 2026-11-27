type DemoBadgeProps = {
  className?: string;
  tone?: "dark" | "light";
};

/** Örnek veri kullanılırken her zaman görünen küçük uyarı rozeti. */
export function DemoBadge({ className = "", tone = "dark" }: DemoBadgeProps) {
  const palette =
    tone === "dark"
      ? "bg-ink/85 text-paper ring-paper/15"
      : "bg-paper/90 text-ink ring-ink/15";
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide ring-1 backdrop-blur ${palette} ${className}`}
    >
      <span className="relative flex size-1.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-orange opacity-75" />
        <span className="relative inline-flex size-1.5 rounded-full bg-orange" />
      </span>
      Önizleme · örnek veri
    </span>
  );
}
