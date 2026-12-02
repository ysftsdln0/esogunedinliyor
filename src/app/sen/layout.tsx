import Link from "next/link";
import type { ReactNode } from "react";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { SITE } from "@/config/site";

export default function SenLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grain relative isolate min-h-dvh bg-night-deep text-cream">
      <header className="px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-md text-salmon focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-salmon"
          >
            <BrandWordmark className="text-sm" handleClassName="headline-x" />
          </Link>

          <Link
            href="/hikaye"
            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-cream/30 px-4 text-xs font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream sm:text-sm"
          >
            Kampüs hikâyesi
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 pb-8 pt-4 sm:px-8 sm:pb-12">
        {children}

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-cream/15 pt-5 text-xs text-cream/70">
          <span>{SITE.disclaimer}</span>
          <Link href="/kvkk" className="touch-target relative underline underline-offset-4 hover:text-cream">
            KVKK Aydınlatma Metni
          </Link>
        </footer>
      </div>
    </main>
  );
}
