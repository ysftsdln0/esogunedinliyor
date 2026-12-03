/**
 * Ana sayfa açılış (intro) perdesinin durumu.
 *
 * Kararı React değil, `<head>` içindeki küçük satır içi betik verir: ilk boyamadan
 * önce çalışır, `html[data-intro]` özniteliğini yazar ve CSS perdeyi yalnızca bu
 * öznitelik varken görünür yapar. JS kapalıysa, hareket azaltılmışsa ya da bu
 * sekmede zaten oynadıysa öznitelik hiç yazılmaz, perde görünmez.
 *
 * Durumlar: `play` (perde oynuyor, hero giriş animasyonları duraklatılmış),
 * `reveal` (perde açılıyor, hero animasyonları oynuyor), `done` (bitti ya da atlandı).
 */
export type IntroState = "play" | "reveal" | "done";

declare global {
  interface Window {
    /**
     * Durumun asıl kaynağı. Geliştirme modunda React Strict Mode yeniden bağlarken
     * `<html>` özniteliklerini sıfırlıyor; bileşen özniteliği buradan geri yazar.
     */
    __esoguIntro?: IntroState;
  }
}

/** Oturum (sekme) başına bir kez: bu anahtar varsa intro oynamaz. */
export const INTRO_STORAGE_KEY = "esogu-intro-seen";

/** Perde sütunlarının yükselme animasyonu; ilki başlayınca hero açılır, sonuncusu bitince intro biter. */
const LIFT_ANIMATION = "intro-lift";

/**
 * Perde hiç başlamazsa (CSS gelmedi, sekme arka planda kaldı) sayfa kilitli kalmasın diye
 * üst sınır. Normal akışta intro ~2.1 sn'de animasyon olayıyla biter.
 */
const SAFETY_TIMEOUT_MS = 6000;

/**
 * `<head>` içinde, ilk boyamadan önce çalışan betik. Yalnızca `/` yolunda, hareket
 * azaltılmamışsa ve bu sekmede intro henüz oynamadıysa çalışır. Dokunma, tekerlek
 * ya da herhangi bir tuş intro'yu anında bitirir. React'e bağlı değildir: JS paketi
 * geç gelse bile perde zamanında açılır ve atlanabilir.
 */
export const INTRO_BOOT_SCRIPT = `(function(){try{var w=window,d=document.documentElement;if(location.pathname!=="/"||w.sessionStorage.getItem(${JSON.stringify(INTRO_STORAGE_KEY)})||w.matchMedia("(prefers-reduced-motion: reduce)").matches)return;w.sessionStorage.setItem(${JSON.stringify(INTRO_STORAGE_KEY)},"1");var o={capture:true,passive:true};function off(){w.removeEventListener("pointerdown",skip,o);w.removeEventListener("keydown",skip,o);w.removeEventListener("wheel",skip,o);document.removeEventListener("animationstart",onStart,true);document.removeEventListener("animationend",onEnd,true)}function set(s){if(w.__esoguIntro==="done")return;w.__esoguIntro=s;d.setAttribute("data-intro",s);if(s==="done")off()}function skip(){set("done")}function onStart(e){if(e.animationName===${JSON.stringify(LIFT_ANIMATION)}&&w.__esoguIntro==="play")set("reveal")}function onEnd(e){if(e.animationName===${JSON.stringify(LIFT_ANIMATION)}&&e.target&&e.target.hasAttribute&&e.target.hasAttribute("data-intro-last"))set("done")}w.addEventListener("pointerdown",skip,o);w.addEventListener("keydown",skip,o);w.addEventListener("wheel",skip,o);document.addEventListener("animationstart",onStart,true);document.addEventListener("animationend",onEnd,true);w.setTimeout(skip,${SAFETY_TIMEOUT_MS});set("play")}catch(e){}})();`;
