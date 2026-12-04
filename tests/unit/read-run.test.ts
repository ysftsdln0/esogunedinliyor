import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OcrStep, type SelectedImageStatus } from "@/components/upload/OcrStep";
import { loadAltcha } from "@/components/upload/altcha-loader";
import {
  BROWSER_READ_RUN_DEPS,
  abortReadRun,
  NOTHING_READ_ERROR,
  READ_CONCURRENCY,
  readStopError,
  resetReadingImages,
  runImageRead,
  type ReadRunDeps,
  type ReadRunImage,
  type ReadRunOutcome,
} from "@/components/upload/read-run";
import { cachedLoader } from "@/lib/cached-import";
import type { ImageReadResult } from "@/lib/upload-contract";
import { minutesUnreadMessage } from "@/lib/upload-form";
import { isReadablePage, type ReadCache } from "@/lib/wrapped-read/read-cache";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";
import { sanitizeName } from "@/server/wrapped-read-sanitize";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

/** Kart tanındı ama hiçbir değer okunamadı (ör. bulanık ekran görüntüsü). */
const BLURRED = page({ year: 2026, topArtists: ["", ""] });

function image(id: string, name = `${id}.jpg`): ReadRunImage {
  const type = name.endsWith(".heic") ? "image/heic" : "image/jpeg";
  return { id, file: new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type }) };
}

/**
 * Sahte okuyucu: görsel adına göre sayfa döner ve her gerçek okumayı (`/api/gorsel-oku`
 * isteği) sayar. HEIC yalnız uzantıdan anlaşılır; hazırlama dosyayı aynen geçirir.
 */
function fakeReader(pagesByName: Record<string, ReadPage | ImageReadResult>) {
  const reads: string[] = [];
  const deps: ReadRunDeps = {
    loadBotCheck: async () => undefined,
    readHeader: async () => undefined,
    isHeic: (file) => file.name.endsWith(".heic"),
    prepare: async (file) => file,
    read: async (blob) => {
      const name = (blob as File).name;
      reads.push(name);
      const entry = pagesByName[name];
      if (entry === undefined) throw new Error(`beklenmeyen görsel: ${name}`);
      return "isWrapped" in entry ? { ok: true, data: { page: entry } } : entry;
    },
  };
  return { deps, reads };
}

async function run(images: ReadRunImage[], cache: ReadCache, deps: ReadRunDeps) {
  const statuses = new Map<string, SelectedImageStatus>();
  const outcome = await runImageRead({
    images,
    cache,
    controller: new AbortController(),
    isLatestRun: () => true,
    onStatuses: (next) => next.forEach((status, id) => statuses.set(id, status)),
    onProgress: () => undefined,
    deps,
  });
  return { outcome, statuses };
}

const noop = () => undefined;

/** 2. adımın hata paneli (`OcrStep`), okuma sonucunun gerçek hata eşlemesiyle. */
function renderStop(outcome: ReadRunOutcome, images: ReadRunImage[]): string {
  if (outcome.kind !== "conflict" && outcome.kind !== "nothing_read") {
    throw new Error(`3. adımı açmayan sonuç bekleniyordu: ${outcome.kind}`);
  }
  const props: ComponentProps<typeof OcrStep> = {
    headingRef: createRef<HTMLHeadingElement>(),
    imageReadEnabled: true,
    readAvailabilityChecking: false,
    fileInputRef: createRef<HTMLInputElement>(),
    images: images.map((item) => ({ ...item, previewUrl: `blob:${item.id}`, status: "done" })),
    dragActive: false,
    ocrRunning: false,
    ocrProgress: null,
    ocrCancelled: false,
    ocrError: readStopError(outcome),
    selectionNotice: null,
    onDragActiveChange: noop,
    onFileInputChange: noop,
    onDropFiles: noop,
    onPickAppend: noop,
    onPickReplace: noop,
    onRemoveImage: noop,
    onClearImages: noop,
    onRunOcr: noop,
    onCancelOcr: noop,
    onRetryReadAvailability: noop,
    onBack: noop,
  };
  return renderToStaticMarkup(createElement(OcrStep, props));
}

const html = (text: string) => text.replace(/&/g, "&amp;");
const errorPanel = (markup: string) => /<div role="alert"[\s\S]*?<\/div><\/div>/.exec(markup)?.[0] ?? "";

describe("read run: conflict-only stop", () => {
  const conflicts: [string, ReadPage, ReadPage, RegExp][] = [
    ["minutes", page({ minutes: 12_345 }), page({ minutes: 12_346 }), /Görsellerde farklı dakika okundu: #1’de 12\.345, #2’de 12\.346\./],
    [
      "artists",
      page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon"] }),
      page({ cardKinds: ["top_artists"], topArtists: ["Gölge", "Gece Feneri"] }),
      /Görsellerdeki sanatçı listeleri birbirini tutmuyor ya da aynı ad iki sırada okundu\./,
    ],
    [
      "tracks",
      page({ cardKinds: ["top_tracks"], topTracks: [{ title: "Gece Feneri", artist: null }] }),
      page({ cardKinds: ["top_tracks"], topTracks: [{ title: "Kumsal", artist: null }] }),
      /Görsellerdeki şarkı listeleri birbirini tutmuyor ya da aynı şarkı iki sırada okundu\./,
    ],
    ["genre", page({ topGenre: "Kumsal Pop" }), page({ topGenre: "Gece Caz" }), /Görsellerde farklı tür okundu\./],
  ];

  it.each(conflicts)("stays on step 2 with the %s conflict, keeps both pages cached and offers no retry", async (_label, first, second, text) => {
    const images = [image("img-1", "a.jpg"), image("img-2", "b.jpg")];
    const cache: ReadCache = new Map();
    const { deps, reads } = fakeReader({ "a.jpg": first, "b.jpg": second });
    const { outcome, statuses } = await run(images, cache, deps);

    expect(outcome.kind).toBe("conflict");
    if (outcome.kind !== "conflict") return;
    expect(outcome.message).toMatch(text);
    expect(outcome.message).toContain("yanlış görseli ✕ ile kaldırıp “Görselleri oku”ya bas");
    expect(outcome.message).not.toBe(NOTHING_READ_ERROR);
    // Önbellekten atılmaz: iki sayfa da okunabilir.
    expect([...cache.keys()]).toEqual(["img-1", "img-2"]);
    expect(statuses.get("img-1")).toBe("done");
    expect(statuses.get("img-2")).toBe("done");
    expect(reads).toEqual(["a.jpg", "b.jpg"]);

    const markup = renderStop(outcome, images);
    const panel = errorPanel(markup);
    expect(panel).toContain("Görseller birbirini tutmadığı için hiçbir bilgi alınamadı.");
    expect(panel).not.toContain("Tekrar dene");
    expect(panel).toContain("Farklı görsel seç");
    expect(panel).not.toContain(html(NOTHING_READ_ERROR));
  });

  it("says the track conflict may be one title read in two slots", async () => {
    // Her görsel tek başına tutarlı; birleşince aynı şarkı iki sıraya düşer ve ikisi de boşalır.
    const first = page({ cardKinds: ["top_tracks"], topTracks: [{ title: "Gece Feneri", artist: null }] });
    const second = page({ cardKinds: ["top_tracks"], topTracks: [{ title: "", artist: null }, { title: "gece feneri", artist: null }] });
    const { deps } = fakeReader({ "a.jpg": first, "b.jpg": second });
    const { outcome } = await run([image("img-1", "a.jpg"), image("img-2", "b.jpg")], new Map(), deps);
    expect(outcome.kind).toBe("conflict");
    if (outcome.kind !== "conflict") return;
    expect(outcome.message).toContain("Görsellerdeki şarkı listeleri birbirini tutmuyor ya da aynı şarkı iki sırada okundu.");
  });

  it("reaches step 3 without new reads after the wrong image is removed", async () => {
    const cache: ReadCache = new Map();
    const { deps, reads } = fakeReader({ "a.jpg": page({ minutes: 12_345 }), "b.jpg": page({ minutes: 12_346 }) });
    const first = await run([image("img-1", "a.jpg"), image("img-2", "b.jpg")], cache, deps);
    expect(first.outcome.kind).toBe("conflict");
    expect(reads).toHaveLength(2);

    // `handleRemoveImage`: kaldırılan görselin kaydı silinir, kalan sayfa önbellekte.
    cache.delete("img-2");
    const second = await run([image("img-1", "a.jpg")], cache, deps);
    expect(second.outcome.kind).toBe("review");
    if (second.outcome.kind !== "review") return;
    expect(second.outcome.draft.minutes).toEqual({ value: 12_345, confidence: "high" });
    expect(reads).toHaveLength(2);
  });

  it("numbers conflicting minutes by their step 2 position when a HEIC image comes first", async () => {
    const images = [image("img-0", "kart.heic"), image("img-1", "a.jpg"), image("img-2", "b.jpg")];
    const { deps } = fakeReader({ "a.jpg": page({ minutes: 12_345 }), "b.jpg": page({ minutes: 12_346 }) });
    const { outcome, statuses } = await run(images, new Map(), deps);
    expect(statuses.get("img-0")).toBe("heic");
    expect(outcome.kind).toBe("conflict");
    if (outcome.kind !== "conflict") return;
    expect(outcome.message).toContain("Görsellerde farklı dakika okundu: #2’de 12.345, #3’te 12.346.");
  });
});

describe("read run: step 3 conflict numbers", () => {
  it("counts an earlier HEIC image in the #N numbers of the step 3 conflict", async () => {
    const images = [image("img-0", "kart.heic"), image("img-1", "a.jpg"), image("img-2", "b.jpg")];
    const { deps } = fakeReader({
      // Sanatçılar uzlaşır (3. adım açılır), dakika çelişir.
      "a.jpg": page({ topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 }),
      "b.jpg": page({ topArtists: ["Kuzey Rüzgarı"], minutes: 12_346 }),
    });
    const { outcome } = await run(images, new Map(), deps);
    expect(outcome.kind).toBe("review");
    if (outcome.kind !== "review") return;
    expect(outcome.unreadableNotices).toEqual(["#1 (kart.heic) — HEIC biçimi desteklenmez"]);
    expect(minutesUnreadMessage(outcome.conflicts)).toContain("Görsellerde farklı dakika okundu: #2’de 12.345, #3’te 12.346.");
  });
});

describe("read run: true nothing_read", () => {
  it("leaves nothing cached for unreadable pages and offers retry", async () => {
    const images = [image("img-1", "a.jpg"), image("img-2", "b.jpg")];
    const cache: ReadCache = new Map();
    const { deps } = fakeReader({ "a.jpg": BLURRED, "b.jpg": EMPTY_READ_PAGE });
    const { outcome, statuses } = await run(images, cache, deps);
    expect(outcome).toEqual({ kind: "nothing_read" });
    expect(cache.size).toBe(0);
    expect(statuses.get("img-1")).toBe("unreadable");

    const panel = errorPanel(renderStop(outcome, images));
    expect(panel).toContain(html(NOTHING_READ_ERROR));
    expect(panel).toContain("Tekrar dene");
  });

  // Savunma amaçlı atma: sunucu temizlemesi anahtarı boş değeri boşalttığı için gerçek
  // okumada `nothing_read` ile biten bir okumanın önbellekte sayfası kalmaz. Bu test
  // önbelleğe elle böyle bir sayfa koyar.
  it("defensively evicts a cached page whose values all merge away, so retry reads every image again", async () => {
    expect(sanitizeName("•••", true, 1)).toBe("");
    const degenerate = page({ cardKinds: ["top_artists"], topArtists: ["•••"] });
    expect(isReadablePage(degenerate)).toBe(true);
    const images = [image("img-1", "a.jpg"), image("img-2", "bos.jpg")];
    // Önceki okumadan kalan kayıt.
    const cache: ReadCache = new Map([["img-1", degenerate]]);
    const { deps, reads } = fakeReader({ "a.jpg": BLURRED, "bos.jpg": BLURRED });

    const first = await run(images, cache, deps);
    expect(first.outcome).toEqual({ kind: "nothing_read" });
    expect(reads).toEqual(["bos.jpg"]);
    expect(cache.size).toBe(0);

    await run(images, cache, deps);
    expect(reads).toEqual(["bos.jpg", "a.jpg", "bos.jpg"]);
  });
});

describe("read run: cache", () => {
  it("never caches a blank page of a successful run and re-reads only that image next time", async () => {
    const images = [image("img-1", "a.jpg"), image("img-2", "bos.jpg")];
    const cache: ReadCache = new Map();
    const artists = page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 });
    const { deps, reads } = fakeReader({ "a.jpg": artists, "bos.jpg": BLURRED });

    const first = await run(images, cache, deps);
    expect(first.outcome.kind).toBe("review");
    if (first.outcome.kind !== "review") return;
    expect([...cache.keys()]).toEqual(["img-1"]);
    expect(first.statuses.get("img-2")).toBe("unreadable");
    expect(first.outcome.unreadableNotices).toEqual(["#2 (bos.jpg) — Wrapped / Recap / Replay kartı algılanamadı"]);

    // 3. adımdan dönüş: okunabilir sayfa önbellekten, boş görsel yeniden gönderilir.
    const second = await run(images, cache, deps);
    expect(second.outcome.kind).toBe("review");
    expect(second.statuses.get("img-1")).toBe("done");
    expect(reads).toEqual(["a.jpg", "bos.jpg", "bos.jpg"]);
  });

  it("stops on a fatal error of the uncached blank image even though the other pages are cached", async () => {
    const images = [image("img-1", "a.jpg"), image("img-2", "bos.jpg")];
    const cache: ReadCache = new Map([["img-1", page({ topArtists: ["Kuzey Rüzgarı"], minutes: 1 })]]);
    const budget: ImageReadResult = {
      ok: false,
      error: { code: "read_unavailable", message: "Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene." },
    };
    const { deps } = fakeReader({ "bos.jpg": budget });
    const { outcome } = await run(images, cache, deps);
    expect(outcome).toEqual({ kind: "fatal", error: budget.error });
  });
});

describe("resetReadingImages", () => {
  it("returns only the half-read images to pending", () => {
    const items: { id: string; status: SelectedImageStatus }[] = [
      { id: "a", status: "reading" },
      { id: "b", status: "done" },
      { id: "c", status: "unreadable" },
      { id: "d", status: "heic" },
      { id: "e", status: "pending" },
    ];
    expect(resetReadingImages(items).map((item) => item.status)).toEqual(["pending", "done", "unreadable", "heic", "pending"]);
    expect(items[0].status).toBe("reading");
  });
});

/** İptal ve eskimiş okuma testlerinin gözlemcisi: yazılan her rozet ve ilerleme. */
function observedRun(images: ReadRunImage[], cache: ReadCache, deps: ReadRunDeps) {
  const controller = new AbortController();
  const state = { latest: true };
  const statuses = new Map<string, SelectedImageStatus>();
  const progress: number[] = [];
  const outcome = () => runImageRead({
    images,
    cache,
    controller,
    isLatestRun: () => state.latest,
    onStatuses: (next) => next.forEach((status, id) => statuses.set(id, status)),
    onProgress: (finished) => progress.push(finished),
    deps,
  });
  return { controller, state, statuses, progress, outcome };
}

/** Okumayı durduran iki yol: öğrencinin iptali ve yeni bir okumanın başlaması. */
const STOPPERS: [string, (run: ReturnType<typeof observedRun>) => void][] = [
  ["the student cancels", (run) => run.controller.abort()],
  ["a newer run starts", (run) => {
    run.state.latest = false;
  }],
];

describe.each(STOPPERS)("read run: stops when %s", (_label, stop) => {
  const readable = page({ topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 });

  it("during the header checks: no further header reads, no badges, not reported as HEIC only", async () => {
    const { deps, reads } = fakeReader({});
    let headerReads = 0;
    const run = observedRun([image("img-1", "a.heic"), image("img-2", "b.heic")], new Map(), {
      ...deps,
      readHeader: async () => {
        headerReads += 1;
        stop(run);
        return undefined;
      },
    });
    expect(await run.outcome()).toEqual({ kind: "stopped" });
    expect(headerReads).toBe(1);
    expect(run.statuses.size).toBe(0);
    expect(reads).toEqual([]);
  });

  it("while an image is being prepared: it is never sent", async () => {
    const { deps, reads } = fakeReader({ "a.jpg": readable });
    const run = observedRun([image("img-1", "a.jpg")], new Map(), {
      ...deps,
      prepare: async (file) => {
        stop(run);
        return file;
      },
    });
    expect(await run.outcome()).toEqual({ kind: "stopped" });
    expect(reads).toEqual([]);
  });

  it("while preparing fails: the image is not marked unreadable", async () => {
    const { deps } = fakeReader({});
    const run = observedRun([image("img-1", "a.jpg")], new Map(), {
      ...deps,
      prepare: async () => {
        stop(run);
        throw new Error("görsel çözülemedi");
      },
    });
    expect(await run.outcome()).toEqual({ kind: "stopped" });
    expect(run.statuses.get("img-1")).toBe("reading");
    expect(run.progress).toEqual([0]);
  });

  it("mid-read: a late answer is neither cached nor shown, and the cached page does not open step 3", async () => {
    // Önbellekteki sayfa tek başına 3. adımı açardı; durdurulan okuma onu birleştirmemeli.
    const cache: ReadCache = new Map([["img-1", readable]]);
    const run = observedRun([image("img-1", "a.jpg"), image("img-2", "b.jpg")], cache, {
      ...fakeReader({}).deps,
      read: async () => {
        stop(run);
        return { ok: true, data: { page: page({ topGenre: "Gece Caz" }) } };
      },
    });
    expect(await run.outcome()).toEqual({ kind: "stopped" });
    expect([...cache.keys()]).toEqual(["img-1"]);
    expect(run.statuses.get("img-2")).toBe("reading");
    expect(run.progress).toEqual([0, 1]);
  });
});

describe("read run: fatal error", () => {
  it("aborts the reads in flight, starts no new one and leaves their badges to be reset", async () => {
    const readable = page({ topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 });
    const budget: ImageReadResult = {
      ok: false,
      error: { code: "read_unavailable", message: "Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene." },
    };
    const sent: string[] = [];
    const aborted: string[] = [];
    const cache: ReadCache = new Map();
    const images = ["a", "b", "c", "d"].map((name) => image(`img-${name}`, `${name}.jpg`));
    const run = observedRun(images, cache, {
      ...fakeReader({}).deps,
      read: (blob, signal) => {
        const name = (blob as File).name;
        sent.push(name);
        if (name === "a.jpg") return Promise.resolve(budget);
        // Uçuştaki okuma: iptalde reddedilir; iptal gelmezse kısa süre sonra yanıtlar.
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve({ ok: true, data: { page: readable } }), 20);
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            aborted.push(name);
            reject(new DOMException("iptal", "AbortError"));
          });
        });
      },
    });

    expect(await run.outcome()).toEqual({ kind: "fatal", error: budget.error });
    expect(sent).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(aborted).toEqual(["b.jpg", "c.jpg"]);
    expect(cache.size).toBe(0);
    expect(run.statuses.get("img-b")).toBe("reading");
    expect(run.statuses.get("img-c")).toBe("reading");
    const badges = images.map((item) => ({ status: run.statuses.get(item.id) ?? ("pending" as const) }));
    expect(resetReadingImages(badges).map((item) => item.status)).toEqual(["pending", "pending", "pending", "pending"]);
  });
});

describe("abortReadRun (cancel, “← Geri”, a new read)", () => {
  it("does nothing when no read is running", () => {
    const resetBadges = vi.fn();
    const ref: { current: AbortController | null } = { current: null };
    abortReadRun(ref, resetBadges);
    expect(resetBadges).not.toHaveBeenCalled();
    expect(ref.current).toBeNull();
  });

  it("stops the running read and returns its “Okunuyor…” badges to waiting", async () => {
    const readable = page({ topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 });
    const images = ["a", "b", "c", "d"].map((name) => image(`img-${name}`, `${name}.jpg`));
    let markInFlight: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      markInFlight = resolve;
    });
    let sent = 0;
    const run = observedRun(images, new Map(), {
      ...fakeReader({}).deps,
      read: (blob, signal) => {
        sent += 1;
        if ((blob as File).name === "a.jpg") return Promise.resolve({ ok: true, data: { page: readable } });
        if (sent === READ_CONCURRENCY + 1) markInFlight();
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("iptal", "AbortError")));
        });
      },
    });
    // `UploadFlow`taki `ocrAbortRef`: süren okumanın denetimi.
    const ref: { current: AbortController | null } = { current: run.controller };
    const outcome = run.outcome();
    await inFlight;

    const badges = () => images.map((item) => run.statuses.get(item.id) ?? ("pending" as const));
    expect(badges()).toEqual(["done", "reading", "reading", "reading"]);

    let shown = badges().map((status) => ({ status }));
    abortReadRun(ref, () => {
      shown = resetReadingImages(shown);
    });

    expect(run.controller.signal.aborted).toBe(true);
    expect(ref.current).toBeNull();
    expect(await outcome).toEqual({ kind: "stopped" });
    expect(shown.map((item) => item.status)).toEqual(["done", "pending", "pending", "pending"]);

    // İkinci çağrı (ör. iptalden sonra "← Geri") rozetlere yeniden dokunmaz.
    const resetBadges = vi.fn();
    abortReadRun(ref, resetBadges);
    expect(resetBadges).not.toHaveBeenCalled();
  });
});

describe("bot check preload", () => {
  const readable = page({ topArtists: ["Kuzey Rüzgarı"] });

  it("starts loading the bot check module before the first image is sent, without waiting for it", async () => {
    const { deps } = fakeReader({ "a.jpg": readable });
    const loadBotCheck = vi.fn(() => new Promise<unknown>(() => undefined));
    const preloadedBeforeRead: boolean[] = [];
    const { outcome } = await run([image("a")], new Map(), {
      ...deps,
      loadBotCheck,
      read: (blob, signal) => {
        preloadedBeforeRead.push(loadBotCheck.mock.calls.length === 1);
        return deps.read(blob, signal);
      },
    });
    expect(preloadedBeforeRead).toEqual([true]);
    expect(loadBotCheck).toHaveBeenCalledOnce();
    expect(outcome.kind).toBe("review");
  });

  it("preloads when every readable image comes from the cache (step 3 opens right away)", async () => {
    const { deps, reads } = fakeReader({});
    const loadBotCheck = vi.fn(async () => undefined);
    const { outcome } = await run([image("a")], new Map([["a", readable]]), { ...deps, loadBotCheck });
    expect(reads).toEqual([]);
    expect(outcome.kind).toBe("review");
    expect(loadBotCheck).toHaveBeenCalledOnce();
  });

  it("does not preload when only HEIC images are selected", async () => {
    const { deps, reads } = fakeReader({});
    const loadBotCheck = vi.fn(async () => undefined);
    const { outcome } = await run([image("a", "a.heic"), image("b", "b.heic")], new Map(), { ...deps, loadBotCheck });
    expect(outcome).toEqual({ kind: "heic_only" });
    expect(reads).toEqual([]);
    expect(loadBotCheck).not.toHaveBeenCalled();
  });

  it("does not preload when the read stops during the header checks", async () => {
    const { deps } = fakeReader({});
    const loadBotCheck = vi.fn(async () => undefined);
    const run = observedRun([image("a")], new Map(), {
      ...deps,
      loadBotCheck,
      readHeader: async () => {
        run.controller.abort();
        return undefined;
      },
    });
    expect(await run.outcome()).toEqual({ kind: "stopped" });
    expect(loadBotCheck).not.toHaveBeenCalled();
  });

  it("loads the same shared ALTCHA module the widget uses", () => {
    expect(BROWSER_READ_RUN_DEPS.loadBotCheck).toBe(loadAltcha);
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("Loading chunk failed"))],
    ["throws", (): Promise<unknown> => {
      throw new Error("boom");
    }],
  ])("stays silent when the preload %s", async (_label, loadBotCheck) => {
    const { deps } = fakeReader({ "a.jpg": readable });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { outcome } = await run([image("a")], new Map(), { ...deps, loadBotCheck });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(outcome.kind).toBe("review");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("lets the next caller retry after a failed preload", async () => {
    const load = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("Loading chunk failed"))
      .mockResolvedValueOnce("altcha");
    const shared = cachedLoader(load);
    const { deps } = fakeReader({ "a.jpg": readable });
    await run([image("a")], new Map(), { ...deps, loadBotCheck: shared });
    await expect(shared()).resolves.toBe("altcha");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
