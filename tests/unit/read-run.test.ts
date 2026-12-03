import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OcrStep, type SelectedImageStatus } from "@/components/upload/OcrStep";
import {
  NOTHING_READ_ERROR,
  readStopError,
  resetReadingImages,
  runImageRead,
  type ReadRunDeps,
  type ReadRunImage,
  type ReadRunOutcome,
} from "@/components/upload/read-run";
import type { ImageReadResult } from "@/lib/upload-contract";
import type { ReadCache } from "@/lib/wrapped-read/read-cache";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";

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

describe("read run: true nothing_read", () => {
  it("evicts every image of the run and offers retry", async () => {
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
    expect(first.outcome.unreadableNotices).toEqual(["#2 (bos.jpg) — Wrapped kartı algılanamadı"]);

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
