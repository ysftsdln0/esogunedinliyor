import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: {
    default: "Yönetim Paneli",
    template: "%s · Yönetim Paneli",
  },
  robots: { index: false, follow: false },
};

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-neutral-50 font-sans text-neutral-950 antialiased">
      {children}
    </div>
  );
}
