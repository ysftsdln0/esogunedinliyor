import Link from "next/link";
import type { ReactNode } from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { SITE } from "@/config/site";

export default function SenLayout({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-ink text-paper">
      <header className="border-b-2 border-paper/15 bg-ink px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-lime px-3.5 py-1.5 text-ink shadow-[3px_3px_0_#ff4fb6] transition-transform hover:-translate-y-0.5"
          >
            <EqualizerBars
              count={3}
              colors={["#3d2bff", "#ff4fb6", "#0b0b0b"]}
              className="h-3"
              barClassName="w-[2.5px] rounded-full"
            />
            <span className="headline-wide text-sm lowercase text-ink">
              {SITE.handle}
            </span>
          </Link>

          <Link
            href="/hikaye"
            className="rounded-lg border border-paper/25 px-3.5 py-1.5 text-xs font-semibold text-paper/90 transition-colors hover:bg-paper/10 sm:text-sm"
          >
            Kampüs hikâyesi
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 py-8 sm:px-8 sm:py-12">
        {children}

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-paper/15 pt-5 text-xs text-paper/65">
          <span>{SITE.disclaimer}</span>
          <Link href="/kvkk" className="underline underline-offset-4 hover:text-paper">
            KVKK Aydınlatma Metni
          </Link>
        </footer>
      </div>
    </main>
  );
}
