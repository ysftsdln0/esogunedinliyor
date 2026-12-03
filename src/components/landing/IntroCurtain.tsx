"use client";

import { useLayoutEffect, useSyncExternalStore, type CSSProperties } from "react";
import { SITE } from "@/config/site";
import type { IntroState } from "@/lib/intro";

/** Perde sütunları; her birinin altındaki renk bandı CSS'te (`.intro-col:nth-child`). */
const COLUMNS = [0, 1, 2, 3] as const;

type Snapshot = IntroState | "off" | "server";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-intro"] });
  return () => observer.disconnect();
}

function getSnapshot(): Snapshot {
  return window.__esoguIntro ?? "off";
}

/** Sunucu ve hidrasyon: perde işaretlemesi her zaman basılır, görünürlüğü CSS belirler. */
function getServerSnapshot(): Snapshot {
  return "server";
}

/**
 * Ana sayfa açılış perdesi. Durum `<head>` betiğinden gelir (bkz. `src/lib/intro.ts`);
 * bu bileşen yalnızca işaretlemeyi basar ve intro bitince (ya da hiç oynamayacaksa
 * hidrasyondan hemen sonra) DOM'dan kaldırır. Katman sabit konumlu olduğu için
 * altındaki düzeni etkilemez; ekran okuyucudan gizlidir, odaklanabilir öğe içermez.
 */
export function IntroCurtain() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Geliştirmede Strict Mode `<html>` özniteliklerini sıfırlayabiliyor: asıl kaynaktan geri yaz.
  useLayoutEffect(() => {
    if ((state === "play" || state === "reveal") && document.documentElement.dataset.intro !== state) {
      document.documentElement.setAttribute("data-intro", state);
    }
  }, [state]);

  if (state === "off" || state === "done") return null;

  return (
    <div aria-hidden="true" data-testid="intro" className="intro">
      {COLUMNS.map((index) => (
        <div
          key={index}
          className="intro-col"
          data-intro-last={index === COLUMNS.length - 1 ? "" : undefined}
          style={{ "--intro-i": index } as CSSProperties}
        />
      ))}

      <div className="intro-stage">
        <span className="intro-disc" />
        <span className="intro-chip" />
        <p className="intro-copy headline-x">
          <span className="intro-line text-salmon">
            <span className="intro-word" style={{ "--intro-d": "120ms" } as CSSProperties}>
              ESOGÜ
            </span>
          </span>
          <span className="intro-line intro-line-sub text-cream">
            <span className="intro-word" style={{ "--intro-d": "260ms" } as CSSProperties}>
              ne dinliyor?
            </span>
          </span>
          <span className="intro-tag">
            <span className="intro-word" style={{ "--intro-d": "560ms" } as CSSProperties}>
              Wrapped {SITE.year}
            </span>
          </span>
        </p>
      </div>
    </div>
  );
}
