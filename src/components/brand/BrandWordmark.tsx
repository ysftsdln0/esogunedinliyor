import { SITE } from "@/config/site";

type BrandWordmarkProps = {
  /** Kilidin yazı boyutu ve rengi; imza ikisini de buradan alır. */
  className?: string;
  /** Her başlığın kendi marka tipografisi. */
  handleClassName: string;
};

/**
 * Sol üst marka kilidi: kullanıcı adı ve yanında "by macs" imzası, taban
 * çizgisinde hizalı. Dar ekranda sığmazsa imza adın altına iner.
 */
export function BrandWordmark({ className = "", handleClassName }: BrandWordmarkProps) {
  return (
    <span className={`inline-flex flex-wrap items-baseline gap-x-[0.4em] ${className}`}>
      <span className={`leading-[inherit] ${handleClassName}`}>{SITE.handle}</span>{" "}
      <span className="whitespace-nowrap font-sans text-[0.9em] font-semibold lowercase opacity-70">
        {SITE.byline}
      </span>
    </span>
  );
}
