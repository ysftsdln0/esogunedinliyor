import { test as base, type BrowserContext } from "@playwright/test";
import { INTRO_STORAGE_KEY } from "../../src/lib/intro";

export * from "@playwright/test";

/**
 * Ana sayfa açılış perdesini (intro) bu sekmede zaten oynamış sayar: sayfa betiklerinden
 * önce `sessionStorage` bayrağını yazar, böylece `<head>` betiği intro'yu başlatmaz.
 */
async function markIntroSeen(context: BrowserContext) {
  await context.addInitScript((key: string) => {
    try {
      window.sessionStorage.setItem(key, "1");
    } catch {
      // about:blank gibi opak kökenlerde sessionStorage yok; orada intro da yok.
    }
  }, INTRO_STORAGE_KEY);
}

/**
 * Ortak `test`: intro'yu tek yerden atlar. Hem varsayılan `context` / `page` hem de
 * testlerin `browser.newContext()` / `browser.newPage()` ile açtığı bağlamlar kapsanır.
 * Intro'nun kendisini sınayan `intro.spec.ts` bu modülü değil `@playwright/test`'i kullanır.
 */
export const test = base.extend<{ introSeen: void }>({
  introSeen: [
    async ({ browser }, provide) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        await markIntroSeen(context);
        return context;
      };
      try {
        await provide();
      } finally {
        browser.newContext = newContext;
      }
    },
    { auto: true },
  ],
  // Sıralama garantisi: varsayılan bağlam yamadan önce açılmış olsa bile bayrak yazılır.
  context: async ({ context }, provide) => {
    await markIntroSeen(context);
    await provide(context);
  },
});
