import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Figtree } from "next/font/google";
import localFont from "next/font/local";
import { SITE } from "@/config/site";
import "./globals.css";

const archivo = localFont({
  src: "./fonts/archivo-condensed-900.woff2",
  weight: "900",
  style: "normal",
  variable: "--font-archivo",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
});

/**
 * Wrapped başlıkları: Archivo genişlik ekseni 125 (expanded), 800 ağırlık; hero LCP fontu.
 * `optional` + ön yükleme: font ilk boyamaya yetişirse kullanılır, yetişmezse o sayfa
 * görüntülemesinde yedek font kalır. `swap` ilk boyamadan sonra başlığı yeniden
 * akıtıyor, mobilde hero satır sayısı değişip altındaki her şey zıplıyordu.
 */
const archivoExpanded = localFont({
  src: "./fonts/archivo-expanded-800.woff2",
  weight: "800",
  style: "normal",
  variable: "--font-archivo-expanded",
  display: "optional",
  preload: true,
  adjustFontFallback: "Arial",
});

const archivoWide = localFont({
  src: "./fonts/archivo-wide-800.woff2",
  weight: "800",
  style: "normal",
  variable: "--font-archivo-wide",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
});

/** Gövde metni ve düğmeler; hero paragrafı ile CTA genişliği buna bağlı, aynı gerekçeyle `optional`. */
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin", "latin-ext"],
  display: "optional",
  preload: true,
  adjustFontFallback: true,
});

export const metadata: Metadata = {
  title: {
    default: `${SITE.name} ${SITE.year} · ESOGÜ ne dinliyor?`,
    template: `%s · ${SITE.name}`,
  },
  description: SITE.description,
};

export const viewport: Viewport = {
  themeColor: "#1d1b1a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="tr"
      className={`${archivo.variable} ${archivoExpanded.variable} ${archivoWide.variable} ${figtree.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-ink text-paper">{children}</body>
    </html>
  );
}
