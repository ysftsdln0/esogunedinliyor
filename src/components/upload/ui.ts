/**
 * /yukle için Wrapped 2026 koyu tasarım dilinin sınıf sözlüğü. Bileşenler
 * davranışı değil yalnızca görünümü buradan alır; tüm metin/kontrast çiftleri
 * koyu yüzeyde WCAG AA'yı geçer (form kenarları ≥ 3:1).
 */

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon";

/** Adım kartı: grenli zemin üstünde hafif yükseltilmiş koyu yüzey. */
export const panel =
  "space-y-6 rounded-[28px] bg-surface/95 p-5 text-cream ring-1 ring-cream/12 shadow-[0_24px_60px_rgb(0_0_0/35%)] sm:p-8";

/** Küçük bilgi kutusu. */
export const subPanel = "rounded-2xl bg-night-deep/70 p-4 ring-1 ring-cream/12";

export const eyebrow = "text-sm font-medium text-lilac";

export const stepHeading =
  "headline-x mt-2 text-[clamp(1.9rem,7vw,3.2rem)] leading-[1.02]! text-salmon focus:outline-none";

export const lead = "mt-3 text-sm leading-relaxed text-cream/80 sm:text-base";

export const label = "block text-sm font-semibold text-cream";

export const optional = "font-normal text-cream/65";

export const requiredMark = "text-salmon";

export const hint = "text-xs font-medium text-cream/75";

export const errorText = "flex items-center gap-1.5 text-xs font-semibold text-danger";

const fieldBase = `w-full rounded-xl border bg-night-deep px-3.5 text-sm font-medium text-cream placeholder:text-cream/50 transition-colors hover:border-cream/75 focus:border-salmon ${focusRing} [color-scheme:dark] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:border-cream/45`;

export type FieldTone = "default" | "error" | "low" | "unread";

/** Form alanı; ton kenar rengini ve kesik çizgiyi belirler (yalnız renge dayanmaz). */
export function field(tone: FieldTone = "default", height = "h-11"): string {
  const toneClass =
    tone === "error"
      ? "border-danger bg-danger/[0.06]"
      : tone === "low"
        ? "border-warn"
        : tone === "unread"
          ? "border-dashed border-lilac"
          : "border-cream/45";
  return `${fieldBase} ${height} ${toneClass}`;
}

const buttonBase = `inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100 ${focusRing}`;

/**
 * Gönderimi engellenip nedeni okunabilsin diye odaklanabilir kalan düğme
 * (`aria-disabled="true"`) `disabled` ile aynı görünür.
 */
export const primaryButton = `${buttonBase} h-12 bg-salmon px-6 text-sm text-night hover:bg-[#f8b8ae] disabled:bg-salmon/35 disabled:text-night/75 aria-disabled:cursor-not-allowed aria-disabled:bg-salmon/35 aria-disabled:text-night/75 aria-disabled:hover:bg-salmon/35 aria-disabled:active:scale-100`;

export const secondaryButton = `${buttonBase} h-12 border border-cream/45 px-5 text-sm text-cream hover:border-cream/80 hover:bg-cream/8 disabled:opacity-50`;

export const accentButton = `${buttonBase} h-12 border border-lilac/70 px-5 text-sm text-lilac hover:bg-lilac/12 disabled:opacity-50`;

export const smallPrimaryButton = `${buttonBase} h-11 sm:h-10 bg-salmon px-4 text-xs text-night hover:bg-[#f8b8ae] disabled:opacity-50`;

export const smallSecondaryButton = `${buttonBase} h-11 sm:h-10 border border-cream/45 px-4 text-xs text-cream hover:border-cream/80 hover:bg-cream/8 disabled:opacity-50`;

export const smallAccentButton = `${buttonBase} h-11 sm:h-10 border border-lilac/70 px-4 text-xs text-lilac hover:bg-lilac/12 disabled:opacity-50`;

export const iconButton = `grid size-11 place-items-center rounded-full border border-cream/30 text-sm font-semibold text-cream/85 transition-colors hover:border-cream/70 hover:bg-cream/10 hover:text-cream disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent ${focusRing}`;

/** Seçilebilir hap (aria-pressed). */
export function chip(selected: boolean): string {
  return `min-h-11 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${focusRing} ${
    selected
      ? "border-lilac bg-lilac text-night"
      : "border-cream/40 text-cream hover:border-cream/75 hover:bg-cream/8"
  }`;
}

/** Durum bandı tonları. */
export const noticeTone = {
  warn: "rounded-2xl bg-warn/10 px-4 py-3 text-cream ring-1 ring-warn/55",
  danger: "rounded-2xl bg-danger/10 px-4 py-3 text-cream ring-1 ring-danger/60",
  info: "rounded-2xl bg-lilac/10 px-4 py-3 text-cream ring-1 ring-lilac/50",
  success: "rounded-2xl bg-moss px-4 py-3 text-cream ring-1 ring-mint/45",
} as const;

export const divider = "border-t border-cream/12 pt-5";

export const textLink = `font-semibold text-lilac underline underline-offset-4 hover:text-cream ${focusRing} rounded-sm`;
