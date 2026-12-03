"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { loadAltcha } from "@/components/upload/altcha-loader";
import {
  BOT_CHECK_OUTDATED_MESSAGE,
  BOT_CHECK_SLOW_MESSAGE,
  BOT_CHECK_SLOW_MS,
  startBotCheck,
  type BotCheckStart,
} from "@/components/upload/bot-check-start";
import { STALE_DEPLOY_ACTION, STALE_DEPLOY_MESSAGE, UPLOAD_RELOAD_NOTE, reloadPage } from "@/lib/stale-deploy";
import type { BotChallenge } from "@/lib/upload-contract";
import { requestBotChallenge } from "@/server/actions/bot-check";

/**
 * Kendi sunucumuzda doğrulanan ALTCHA proof-of-work kutusu. Widget betiği
 * paketle birlikte bizim origin'imizden gelir (CDN yok); meydan okuma
 * `requestBotChallenge` Server Action'ıyla alınır, çözüm tarayıcıda Web
 * Worker'larda hesaplanır. Hiçbir üçüncü tarafa istek gitmez.
 */

type WidgetState = "loading" | "verifying" | "verified" | "error";

/** Kibar canlı bölgenin metni; hatalar kendi `role="alert"` kutularında okunur. */
const STATE_TEXT: Record<Exclude<WidgetState, "error">, string> = {
  loading: "Doğrulama hazırlanıyor…",
  verifying: "Doğrulanıyor…",
  verified: "Doğrulandı",
};

interface AltchaStateDetail {
  state?: string;
  payload?: string | null;
}

/** Eşzamanlı worker sayısı; düşük uç telefonlarda arayüzü kilitlememek için en fazla 4. */
function workerCount(): number {
  const cores = typeof navigator === "undefined" ? 2 : navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(4, cores));
}

/**
 * Yenileme gerektiren hata: tanınmayan action ya da yüklenemeyen widget modülü. İkisinde de
 * "Tekrar dene" çıkmaz, yenileme uyarısı gösterilir.
 */
type ReloadReason = "stale" | "outdated";

const BUTTON_CLASS =
  "rounded-full border border-cream/45 px-3 py-1 font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon";

/**
 * Odağı yalnız boştaysa (`body` ya da yok) veya kutunun içindeyse taşır: başka bir alana
 * geçip yazan öğrencinin odağı geç gelen sonuçla elinden alınmaz.
 */
function focusUnlessElsewhere(target: HTMLElement | null, container: HTMLElement | null) {
  const active = document.activeElement;
  if (active !== null && active !== document.body && !container?.contains(active)) return;
  target?.focus();
}

type BotCheckWidgetProps = {
  /** Değiştiğinde yeni meydan okuma alınır (ör. başarısız gönderimden sonra; çözümler tek kullanımlıktır). */
  resetKey: number;
  /** Doğrulanınca çözüm yükü, geçersizleşince boş dize. */
  onPayload: (payload: string) => void;
};

export function BotCheckWidget({ resetKey, onPayload }: BotCheckWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const onPayloadRef = useRef(onPayload);
  const runRef = useRef(0);
  const [state, setState] = useState<WidgetState>("loading");
  const [retryKey, setRetryKey] = useState(0);
  /** Sunucu `rate_limited` döndürdüyse onun metni; diğer hatalarda genel metin gösterilir. */
  const [errorText, setErrorText] = useState<string | null>(null);
  /** Yeniden deneme yerine yenileme gerekiyor (site güncellendi ya da modül yüklenemedi). */
  const [reloadReason, setReloadReason] = useState<ReloadReason | null>(null);
  /** Açılış `BOT_CHECK_SLOW_MS`'yi aştı, sonuç hâlâ bekleniyor. */
  const [slow, setSlow] = useState(false);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const slowReloadButtonRef = useRef<HTMLButtonElement>(null);
  /** "Tekrar dene"ye basıldı, sonucu henüz gelmedi; ilk sonuçta temizlenir (tek kullanımlık). */
  const retryRequestedRef = useRef(false);
  /**
   * Sonuç gelince odak kutuda yeni bir öğeye taşınmalıysa artar: "Tekrar dene"nin sonucu
   * geldiğinde (düğme basılınca kalktı), odak kalkan yavaşlık notunun düğmesindeyken ya da
   * süre dolumu yenilemesinde yerine yenisi gelen eski widget'tayken.
   */
  const [focusRequestKey, setFocusRequestKey] = useState(0);
  /** Meydan okuma widget'a kuruldu; widget kendi durumunu bildirene kadar "loading" sürer. */
  const [widgetMounted, setWidgetMounted] = useState(false);

  useEffect(() => {
    onPayloadRef.current = onPayload;
  }, [onPayload]);

  const mountWidget = useCallback((challenge: BotChallenge, run: number, refresh: () => void) => {
    const mount = mountRef.current;
    if (!mount) return;
    mount.replaceChildren();
    const widget = document.createElement("altcha-widget");
    widget.setAttribute("configuration", JSON.stringify({
      challenge,
      auto: "onload",
      type: "checkbox",
      language: "tr",
      hideFooter: true,
      hideLogo: true,
      humanInteractionSignature: false,
      workers: workerCount(),
    }));
    widget.style.setProperty("--altcha-max-width", "100%");
    widget.addEventListener("statechange", (event) => {
      if (runRef.current !== run) return;
      const detail = (event as CustomEvent<AltchaStateDetail>).detail ?? {};
      if (detail.state === "verified" && detail.payload) {
        onPayloadRef.current(detail.payload);
        setState("verified");
      } else if (detail.state === "verifying") {
        onPayloadRef.current("");
        setState("verifying");
      } else if (detail.state === "expired") {
        // 10 dakikalık süre doldu: yenisini al.
        onPayloadRef.current("");
        refresh();
      } else if (detail.state === "error") {
        onPayloadRef.current("");
        setState("error");
      }
    });
    mount.appendChild(widget);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    const mount = mountRef.current;
    const start = () => {
      const run = runRef.current + 1;
      runRef.current = run;
      onPayloadRef.current("");
      setErrorText(null);
      setReloadReason(null);
      setState("loading");
      setSlow(false);
      setWidgetMounted(false);
      // Önceki açılışın sayacı burada kalmaz: sonucu gelince ya da efekt temizlenirken silinir.
      slowTimer = setTimeout(() => setSlow(true), BOT_CHECK_SLOW_MS);
      // Sonuç ne kadar geç gelirse gelsin işlenir; yalnız yerini yeni açılışa bırakan atılır.
      const finish = (outcome: BotCheckStart) => {
        if (cancelled || runRef.current !== run) return;
        clearTimeout(slowTimer);
        // Not sonuçla kalkar; odağı düğmesindeyse `body`ye düşmesin, kutuda kalsın.
        const slowNoteFocused =
          slowReloadButtonRef.current !== null && document.activeElement === slowReloadButtonRef.current;
        // "Tekrar dene" düğmesi basılınca kalktı; sonuç ne olursa olsun odak kutuya döner.
        const retried = retryRequestedRef.current;
        retryRequestedRef.current = false;
        // Süre dolumu yenilemesi: yeni widget eskisinin yerine geçince (`replaceChildren`) ya da
        // hata çıkınca eski widget'taki odak `body`ye düşmesin, kutuda kalsın.
        const widgetFocused = mountRef.current?.contains(document.activeElement) ?? false;
        if (slowNoteFocused || retried || widgetFocused) setFocusRequestKey((key) => key + 1);
        setSlow(false);
        let failure: Exclude<BotCheckStart, { kind: "ready" }>;
        if (outcome.kind === "ready") {
          try {
            mountWidget(outcome.challenge, run, start);
            setWidgetMounted(true);
            return;
          } catch {
            failure = { kind: "error", message: null };
          }
        } else {
          failure = outcome;
        }
        if (failure.kind === "error") setErrorText(failure.message);
        else setReloadReason(failure.kind);
        setState("error");
      };
      void startBotCheck(loadAltcha, requestBotChallenge).then(finish);
    };
    start();
    return () => {
      cancelled = true;
      runRef.current += 1;
      clearTimeout(slowTimer);
      mount?.replaceChildren();
    };
  }, [resetKey, retryKey, mountWidget]);

  // Odak yalnız "Tekrar dene"nin hemen ardından gelen sonuçta ya da odak yavaşlık notunun
  // düğmesinde veya eski widget'tayken gelen sonuçta taşınır: yenileme uyarısının ya da yeni
  // "Tekrar dene"nin düğmesine, ikisi de yoksa (widget kuruldu) kutunun kendisine. İlk açılışta odak adım
  // başlığında, sonraki süre dolumu yenilemesinde öğrencinin yazdığı alanda kalır.
  useEffect(() => {
    if (focusRequestKey === 0) return;
    focusUnlessElsewhere(
      reloadButtonRef.current ?? retryButtonRef.current ?? containerRef.current,
      containerRef.current,
    );
  }, [focusRequestKey]);
  const showReload = state === "error" && reloadReason !== null;
  const showSlow = state === "loading" && slow;

  // Hatalar kendi `role="alert"` kutularında okunur; burada ikinci kez okunmaz. Widget
  // kurulduktan sonra "hazırlanıyor" yeniden okunmaz (yavaşlık notundan sonra yeni metin olurdu).
  const liveText = showSlow
    ? BOT_CHECK_SLOW_MESSAGE
    : state === "error" || (state === "loading" && widgetMounted) ? "" : STATE_TEXT[state];

  return (
    <div
      ref={containerRef}
      // Yalnız programla odaklanır (bkz. `focusRequestKey`); Tab sırasına girmez.
      tabIndex={-1}
      // Odak kutuya düşünce ekran okuyucu neresi olduğunu söyleyebilsin.
      role="group"
      aria-label="Bot doğrulaması"
      data-testid="bot-check"
      data-state={state}
      className="bot-check-dark w-full min-w-0 max-w-full space-y-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
    >
      <div ref={mountRef} className="min-h-[56px] w-full min-w-0 max-w-full overflow-hidden" />
      <p aria-live="polite" className="sr-only">
        {liveText}
      </p>
      {/* Widget kurulunca kendi kutucuğunu gösterir; "hazırlanıyor" yazısı orada kalmaz. */}
      {state === "loading" && !slow && !widgetMounted && (
        <p className="text-xs font-medium text-cream/75">{STATE_TEXT.loading}</p>
      )}
      {showSlow && (
        // Uyarı (`alert`) değil: metni yukarıdaki kibar canlı bölge okur, odak taşınmaz.
        <div data-testid="bot-check-slow" className="flex flex-wrap items-center gap-2 text-xs font-medium text-cream/75">
          <p>{BOT_CHECK_SLOW_MESSAGE}</p>
          <p className="w-full text-cream/80">{UPLOAD_RELOAD_NOTE}</p>
          <button ref={slowReloadButtonRef} type="button" onClick={reloadPage} className={BUTTON_CLASS}>
            {STALE_DEPLOY_ACTION}
          </button>
        </div>
      )}
      {showReload && (
        <StaleDeployNotice
          buttonRef={reloadButtonRef}
          message={reloadReason === "stale" ? STALE_DEPLOY_MESSAGE : BOT_CHECK_OUTDATED_MESSAGE}
          detail={UPLOAD_RELOAD_NOTE}
          detailClassName="w-full text-cream/80"
          className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger"
          buttonClassName={BUTTON_CLASS}
        />
      )}
      {state === "error" && reloadReason === null && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger">
          <span>{errorText ?? "Doğrulama yüklenemedi. Bağlantını kontrol edip tekrar dene."}</span>
          <button
            ref={retryButtonRef}
            type="button"
            onClick={() => {
              retryRequestedRef.current = true;
              setRetryKey((key) => key + 1);
            }}
            className={BUTTON_CLASS}
          >
            Tekrar dene
          </button>
        </div>
      )}
    </div>
  );
}
