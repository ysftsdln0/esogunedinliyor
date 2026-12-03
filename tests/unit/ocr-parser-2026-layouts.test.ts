import { describe, expect, it } from "vitest";
import { parseWrappedOcr, parseWrappedPage, type OcrLine, type OcrPage } from "@/lib/ocr";

/** Uydurma adlarla 2026 kart düzenleri: başlıklar, olumsuz kartlar, kaplama, sıra çıkarımı */

function line(
  text: string,
  y: number,
  options: { x0?: number; x1?: number; height?: number; confidence?: number } = {},
): OcrLine {
  const x0 = options.x0 ?? 60;
  const x1 = options.x1 ?? x0 + Math.max(60, text.length * 16);
  const height = options.height ?? 24;
  return { text, confidence: options.confidence ?? 93, bbox: { x0, y0: y, x1, y1: y + height } };
}

const PAGE = { width: 925, height: 2000 };

/** Uygulama içi özet ızgarası: sol sütun x=176 (değer x=200), sağ sütun x=479 */
function inAppSummary(extra: OcrLine[] = []): OcrPage {
  return {
    ...PAGE,
    lines: [
      line("02:03", 40, { x0: 114, x1: 206 }),
      line("Özetine tekrar göz at", 140, { x0: 54, x1: 450, height: 30 }),
      line("En Çok Dinlenen", 968, { x0: 176, x1: 330, height: 20 }),
      line("Sanatçılar", 993, { x0: 176, x1: 270, height: 26 }),
      line("En Çok Dinlenen Şarkılar", 968, { x0: 479, x1: 712, height: 20 }),
      line("1 Kuzey Rüzgarı", 1036, { x0: 176, x1: 340 }),
      line("1 Gece Feneri", 1036, { x0: 479, x1: 640 }),
      line("2 Mavi İstasyon", 1070, { x0: 176, x1: 350 }),
      line("2 Yağmur Şarkısı", 1070, { x0: 479, x1: 660 }),
      line("3 Gölge Atölyesi", 1104, { x0: 176, x1: 352 }),
      line("3 Çayır Yolu", 1104, { x0: 479, x1: 610 }),
      line("4 Sarı Tramvay", 1138, { x0: 176, x1: 340 }),
      line("4 Kış Güneşi", 1138, { x0: 479, x1: 620 }),
      line("5 Akşam Vapuru", 1172, { x0: 176, x1: 350 }),
      line("5 Deniz Kıyısı", 1172, { x0: 479, x1: 630 }),
      line("Dinlenen Dakika", 1250, { x0: 176, x1: 330, height: 18 }),
      line("En Çok Dinlenen Tür", 1250, { x0: 479, x1: 680, height: 20 }),
      line("27.418", 1292, { x0: 176, x1: 300, height: 34 }),
      line("Anadolu Rock", 1292, { x0: 479, x1: 690, height: 40 }),
      // Sağ kenarda kesik komşu kart
      line("Dinl", 1250, { x0: 870, x1: 925, height: 30 }),
      line("905", 1343, { x0: 886, x1: 925, height: 14 }),
      line("Kısa özetin", 1620, { x0: 55, x1: 192 }),
      line("Diğer hikaye", 1620, { x0: 700, x1: 900 }),
      ...extra,
    ],
  };
}

describe("2026 card layouts", () => {
  it("reads the in-app summary grid with a heading wrapped inside its column", () => {
    const draft = parseWrappedOcr([inAppSummary()]);
    expect(draft.recognizedCards).toEqual(["summary"]);
    expect(draft.topArtists.map((a) => a.value)).toEqual([
      "Kuzey Rüzgarı",
      "Mavi İstasyon",
      "Gölge Atölyesi",
      "Sarı Tramvay",
      "Akşam Vapuru",
    ]);
    expect(draft.topTracks.map((t) => t.title)).toEqual([
      "Gece Feneri",
      "Yağmur Şarkısı",
      "Çayır Yolu",
      "Kış Güneşi",
      "Deniz Kıyısı",
    ]);
    expect(draft.topTracks.every((t) => t.artist === null)).toBe(true);
    // Türkçe binlik ayracı "."
    expect(draft.minutes?.value).toBe(27418);
    expect(draft.topGenre?.value).toBe("Anadolu Rock");
  });

  it("bounds every left-column field before the right column, and every right-column field after it", () => {
    const page = parseWrappedPage(inAppSummary());
    // Sağ sütunun sol kenarı x=479. Liste bandında pay = max(3, 0,12 × satır yüksekliği 24) = 3 → kenar
    // 476; dakika/tür bandında satır yüksekliği 40 → pay 5 → kenar 474
    for (const item of page.topArtists) expect(item.source?.bounds.right).toBe(476);
    for (const item of page.topTracks) {
      expect(item.titleSource?.bounds.right).toBeNull();
      expect(item.titleSource?.bounds.left ?? 0).toBeGreaterThanOrEqual(476);
    }
    // Sayfa satırlarında kelime kutusu yok: satır başına kanıt yok, sütun kenarları tahmini (`soft`)
    expect(page.minutes?.source?.bounds).toEqual({ left: null, right: 474, leftKind: "soft", rightKind: "soft" });
    expect(page.topGenre?.source?.bounds).toEqual({ left: 474, right: null, leftKind: "soft", rightKind: "soft" });
  });

  it("never HIGH for a row merged across both columns ('2 Mavi Okyanus 2 Gece Yarısı')", () => {
    // Sütun başlıkları tek satırda birleşmiş (sayfa geçişinin okuduğu gibi, ikinci başlığın başı bozuk);
    // 2. satır iki sütunu tek satır olarak okunmuş
    const page = parseWrappedPage({
      ...PAGE,
      lines: [
        line("En Çok Dinlenen Sanatçıl&tn Çok Dinlenen Şarkılar", 968, { x0: 82, x1: 760, height: 30 }),
        line("1 Lale Kuzey", 1036, { x0: 82, x1: 344 }),
        line("2 Mavi Okyanus 2 Gece Yarısı", 1070, { x0: 82, x1: 734 }),
        line("3 Sarp Tepe", 1104, { x0: 82, x1: 327 }),
        line("4 Duru", 1138, { x0: 82, x1: 223 }),
        line("5 Kervan", 1172, { x0: 82, x1: 266 }),
      ],
    });
    const merged = page.topArtists.find((item) => item.value.includes("Okyanus"));
    expect(merged).toBeDefined();
    expect(merged?.confidence).toBe("low");
    expect(page.topArtists.find((item) => item.value === "Sarp Tepe")?.confidence).toBe("high");
  });

  it("never takes overlay chrome or the neighbour card's edge as a value", () => {
    const page = parseWrappedPage(inAppSummary());
    const values = [
      ...page.topArtists.map((a) => a.value),
      ...page.topTracks.map((t) => t.title),
      page.topGenre?.value ?? "",
    ];
    for (const chrome of ["Dinl", "905", "Kısa özetin", "Diğer hikaye", "02:03", "Özetine tekrar göz at"]) {
      expect(values).not.toContain(chrome);
    }
  });

  it("separates a glued rank digit only when it matches the row position", () => {
    const page = inAppSummary();
    page.lines = page.lines.map((l) => (l.text === "2 Mavi İstasyon" ? { ...l, text: "2MaviIstasyon" } : l));
    const draft = parseWrappedOcr([page]);
    expect(draft.topArtists[1]?.value).toBe("MaviIstasyon");
  });

  it("a list row whose page text glues the rank to the name ('2HAYALE DALDIM') parses as rank 2 without the digit", () => {
    const list: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("En çok dinlediğin sanatçılar", 200, { x0: 60, x1: 700, height: 50 }),
        line("1 Kuzey Ayaz", 400, { x1: 400, height: 30 }),
        line("2HAYALE DALDIM", 480, { x1: 400, height: 30 }),
        line("3 Mavi Ada", 560, { x1: 400, height: 30 }),
        line("4 Sarı Liman", 640, { x1: 400, height: 30 }),
        line("5 Akşam Yeli", 720, { x1: 400, height: 30 }),
      ],
    };
    const page = parseWrappedPage(list);
    expect(page.topArtists[1].value).toBe("HAYALE DALDIM");
    expect(page.topArtists.map((item) => item.value)).toEqual(["Kuzey Ayaz", "HAYALE DALDIM", "Mavi Ada", "Sarı Liman", "Akşam Yeli"]);
  });

  it("infers a missing rank digit from the row position at low confidence and asks for a digit re-read", () => {
    const page = inAppSummary();
    page.lines = page.lines.map((l) =>
      l.text === "4 Sarı Tramvay" ? { ...l, text: "Sarı Tramvay", bbox: { ...l.bbox, x0: 200 } } : l,
    );
    const parsed = parseWrappedPage(page);
    expect(parsed.topArtists[3]).toMatchObject({ value: "Sarı Tramvay", confidence: "low" });
    expect(parsed.rankChecks).toContainEqual(
      expect.objectContaining({ list: "artists", index: 3, rank: 4 }),
    );
  });

  it("keeps a row whose value the page pass lost as an empty slot with a crop to re-read", () => {
    const page = inAppSummary();
    page.lines = page.lines.map((l) => (l.text === "3 Gölge Atölyesi" ? { ...l, text: "3", bbox: { ...l.bbox, x1: 190 } } : l));
    const parsed = parseWrappedPage(page);
    expect(parsed.topArtists[2]?.value).toBe("");
    expect(parsed.topArtists[2]?.source?.box.x0).toBeGreaterThan(190);
    expect(parsed.topArtists[3]?.value).toBe("Sarı Tramvay");
  });

  it("marks a truncated summary title low and keeps it verbatim with three dots", () => {
    const page = inAppSummary();
    page.lines = page.lines.map((l) => (l.text === "1 Gece Feneri" ? { ...l, text: "1 Gece Feneri Uzun Yol…" } : l));
    const draft = parseWrappedOcr([page]);
    expect(draft.topTracks[0]).toMatchObject({ title: "Gece Feneri Uzun Yol...", confidence: "low" });
  });

  it("merges a two-line Turkish list heading", () => {
    const draft = parseWrappedOcr([
      {
        lines: [
          line("En çok dinlediğin", 300, { height: 40 }),
          line("sanatçılar", 346, { height: 40 }),
          line("1. Kuzey Rüzgarı", 500, { height: 40 }),
          line("2. Mavi İstasyon", 580, { height: 40 }),
          line("3. Gölge Atölyesi", 660, { height: 40 }),
        ],
      },
    ]);
    expect(draft.recognizedCards).toEqual(["top_artists"]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(["Kuzey Rüzgarı", "Mavi İstasyon", "Gölge Atölyesi"]);
  });

  it("single-artist card: the tallest name line between the heading and the stats", () => {
    const draft = parseWrappedOcr([
      {
        ...PAGE,
        lines: [
          line("En Çok Dinlediğim Sanatçı", 260, { x0: 200, x1: 720, height: 40 }),
          line("Deniz Yıldızı", 1010, { x0: 250, x1: 680, height: 80 }),
          line("En sadık hayranlarının %1'indesin", 1220, { x0: 150, x1: 780, height: 34 }),
          line("Global hayran sıralaması: 4.812", 1300, { x0: 160, x1: 770, height: 34 }),
        ],
      },
    ]);
    expect(draft.recognizedCards).toEqual(["top_artists"]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(["Deniz Yıldızı"]);
    expect(draft.minutes).toBeNull();
  });

  it("single-song card: title after the heading, artist on the next line, play count is not minutes", () => {
    const draft = parseWrappedOcr([
      {
        ...PAGE,
        lines: [
          line("En Çok Dinlediğim Şarkı", 260, { x0: 220, x1: 700, height: 40 }),
          line("Işıklı Sokak", 990, { x0: 240, x1: 690, height: 76 }),
          line("Gölge Atölyesi", 1110, { x0: 300, x1: 630, height: 40 }),
          line("Toplam Çalma Sayısı", 1300, { x0: 280, x1: 650, height: 34 }),
          line("312", 1360, { x0: 400, x1: 520, height: 60 }),
        ],
      },
    ]);
    expect(draft.topTracks.map(({ title, artist }) => ({ title, artist }))).toEqual([
      { title: "Işıklı Sokak", artist: "Gölge Atölyesi" },
    ]);
    expect(draft.minutes).toBeNull();
  });

  it.each([
    ["albums", ["En Çok Dinlediğim Albümler", "1 Kırık Pusula", "2 Mavi Saat"]],
    ["for Artists", ["13,3 Mn", "Dinleyici", "304 Mn", "Saat", "Spotify for Artists"]],
    ["listening age", ["Ne güzel yaş almışsın", "27", "En çok dinlediğin sanatçılar"]],
  ])("%s card yields nothing", (_name, texts) => {
    const draft = parseWrappedOcr([{ lines: texts.map((text, i) => line(text, 200 + i * 80)) }]);
    expect(draft.recognizedCards).toEqual([]);
    expect(draft.topArtists).toEqual([]);
    expect(draft.topTracks).toEqual([]);
    expect(draft.minutes).toBeNull();
    expect(draft.topGenre).toBeNull();
  });

  it("takes minutes only from a minutes context", () => {
    const fromContext = parseWrappedOcr([{ lines: [line("Bu yıl 48.275 dakika dinledin", 300)] }]);
    expect(fromContext.minutes?.value).toBe(48275);

    const artistSpecific = parseWrappedOcr([
      { lines: [line("You spent 1,234 minutes with them", 300)] },
    ]);
    expect(artistSpecific.minutes).toBeNull();

    const fanNumbers = parseWrappedOcr([
      { lines: [line("Top 2% of listeners", 300), line("3,602,155", 360), line("35,650", 420)] },
    ]);
    expect(fanNumbers.minutes).toBeNull();
  });

  it("takes the rank-1 genre of a top genres list without its rank prefix", () => {
    const draft = parseWrappedOcr([
      {
        lines: [
          line("My Top Genres", 300, { height: 40 }),
          line("1 Britpop", 420),
          line("2 Dream Pop", 480),
          line("3 Darkwave", 540),
        ],
      },
    ]);
    expect(draft.topGenre?.value).toBe("Britpop");
  });

  it("empties an implausible genre instead of showing it", () => {
    const page = inAppSummary();
    page.lines = page.lines.map((l) => (l.text === "Anadolu Rock" ? { ...l, text: "Di n I" } : l));
    expect(parseWrappedOcr([page]).topGenre).toBeNull();
  });
});

describe("guards that keep wrong values out", () => {
  it("does not take a unit number without an explicit listening context", () => {
    expect(parseWrappedOcr([{ lines: [line("Podcastlerde 12.345 dakika", 300)] }]).minutes).toBeNull();
    expect(parseWrappedOcr([{ lines: [line("12.345 dakika", 300)] }]).minutes).toBeNull();
  });

  it("drops artist-specific minutes even when the line has an explicit listening context", () => {
    expect(
      parseWrappedOcr([{ lines: [line("Bu sanatçıyla birlikte 1.234 dakika dinledin", 300)] }]).minutes,
    ).toBeNull();
    expect(
      parseWrappedOcr([{ lines: [line("You listened to them for 1,234 minutes, time spent together", 300)] }]).minutes,
    ).toBeNull();
  });

  it("drops artist-specific minutes inside a minutes section and keeps the total", () => {
    const draft = parseWrappedOcr([
      {
        lines: [
          line("Dinleme Dakikası", 300, { x0: 200, x1: 600, height: 40 }),
          line("48.275", 360, { x0: 200, x1: 420, height: 70 }),
          line("1.234 dakikayı onunla birlikte geçirdin", 470, { x0: 200, x1: 760 }),
        ],
      },
    ]);
    expect(draft.minutes?.value).toBe(48275);
  });

  it("stops the single-song card at the play-count label: it is never the artist", () => {
    const draft = parseWrappedOcr([
      {
        ...PAGE,
        lines: [
          line("En Çok Dinlediğim Şarkı", 260, { x0: 220, x1: 700, height: 40 }),
          line("Işıklı Sokak", 990, { x0: 240, x1: 690, height: 76 }),
          line("Toplam Çalma Sayısı", 1090, { x0: 300, x1: 630, height: 40 }),
          line("312", 1150, { x0: 400, x1: 520, height: 60 }),
        ],
      },
    ]);
    expect(draft.topTracks.map(({ title, artist }) => ({ title, artist }))).toEqual([
      { title: "Işıklı Sokak", artist: null },
    ]);
  });

  it("marks a single-artist card low when a second name line is nearly as tall", () => {
    const page = (runnerUpHeight: number): OcrPage => ({
      ...PAGE,
      lines: [
        line("En Çok Dinlediğim Sanatçı", 260, { x0: 200, x1: 720, height: 40 }),
        line("Deniz Yıldızı", 1010, { x0: 250, x1: 680, height: 80 }),
        line("Gölge Atölyesi", 1120, { x0: 250, x1: 680, height: runnerUpHeight }),
        line("En sadık hayranlarının %1'indesin", 1260, { x0: 150, x1: 780, height: 34 }),
      ],
    });
    const close = parseWrappedPage(page(70)).topArtists[0];
    expect(close).toMatchObject({ value: "Deniz Yıldızı", confidence: "low" });
    expect(close.source?.layoutLow).toBe(true);
    const far = parseWrappedPage(page(40)).topArtists[0];
    expect(far).toMatchObject({ value: "Deniz Yıldızı", confidence: "high" });
    expect(far.source?.layoutLow).toBe(false);
  });

  it("empties an implausible name instead of showing it, and drops its crop", () => {
    const draft = parseWrappedPage({
      ...PAGE,
      lines: [
        line("My Top Artists", 300, { height: 40 }),
        line("1 Deniz Yıldızı", 420),
        line("2 a b c", 480),
        line("3 Gölge Atölyesi", 540),
      ],
    });
    expect(draft.topArtists.map((a) => [a.value, a.confidence, a.source === null])).toEqual([
      ["Deniz Yıldızı", "high", false],
      ["", "low", true],
      ["Gölge Atölyesi", "high", false],
    ]);
  });
});
