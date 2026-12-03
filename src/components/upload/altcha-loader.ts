import { cachedLoader } from "@/lib/cached-import";

/**
 * ALTCHA Web Component'i ve Türkçe metinleri; yalnız tarayıcıda yüklenir (SSR'da
 * `customElements` yok), widget bir kez kaydolur. İkisi paralel istenir: iki paket de
 * ortak `globalThis.$altcha` kaydını yoksa kendisi kurar, `altcha/i18n/tr` önce
 * `altcha`'nın yüklenmesine bağlı değildir.
 *
 * Okuma başlarken önden yüklenir (`read-run.ts`), bot doğrulaması kutusu da buradan
 * yükler. Reddedilen yükleme unutulur; sonraki çağrı yeniden dener.
 */
export const loadAltcha = cachedLoader(() => Promise.all([import("altcha"), import("altcha/i18n/tr")]));
