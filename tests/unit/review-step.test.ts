import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_READ_CONFLICTS, type OcrDraft } from "@/lib/wrapped-read/types";
import {
  ARTISTS_CONFLICT_ERROR,
  ARTISTS_UNREAD_ERROR,
  GENRE_CONFLICT_NOTE,
  GENRE_UNREAD_NOTE,
  MINUTES_UNREAD_ERROR,
  TRACKS_CONFLICT_NOTE,
  TRACKS_UNREAD_NOTE,
  isUnreadArtistSlot,
  isUnreadTrackSlot,
  readSections,
} from "@/lib/upload-form";

// Bot doğrulaması Server Action çağırır; statik çizimde yalnız kutunun yerini tutar.
vi.mock("@/server/actions/bot-check", () => ({
  requestBotChallenge: async () => ({ ok: false, error: { code: "bot_check_failed", message: "" } }),
}));

const { ReviewStep } = await import("@/components/upload/ReviewStep");

type ReviewStepProps = ComponentProps<typeof ReviewStep>;

const noop = () => undefined;

function draft(overrides: Partial<OcrDraft> = {}): OcrDraft {
  return {
    topArtists: [
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "", confidence: "high" },
      { value: "Gölge Atölyesi", confidence: "high" },
    ],
    topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    minutes: { value: 48275, confidence: "high" },
    topGenre: { value: "Anadolu Rock", confidence: "high" },
    year: 2025,
    recognizedCards: ["summary"],
    unreadableImages: [],
    ...overrides,
  };
}

/** Kontrol ekranını `UploadFlow` gibi taslaktan doldurur: okunmayan bölümün satırı yok. */
function render(ocrDraft: OcrDraft, overrides: Partial<ReviewStepProps> = {}): string {
  const sections = readSections(ocrDraft);
  const props: ReviewStepProps = {
    headingRef: createRef<HTMLHeadingElement>(),
    faculties: [],
    ocrDraft,
    ocrYear: null,
    unreadableNotices: [],
    readConflicts: NO_READ_CONFLICTS,
    firstName: "",
    lastName: "",
    facultyId: "",
    departmentId: "",
    classYear: "",
    artists: sections.artists
      ? ocrDraft.topArtists.map((artist, slot) => ({
          id: `artist-${slot}`,
          value: artist.value,
          confidence: artist.confidence,
          ocrSlot: slot,
          unread: isUnreadArtistSlot(ocrDraft, slot),
        }))
      : [],
    tracks: sections.tracks
      ? ocrDraft.topTracks.map((track, slot) => ({
          id: `track-${slot}`,
          title: track.title,
          artist: track.artist ?? "",
          confidence: track.confidence,
          missingArtist: track.artist === null && !isUnreadTrackSlot(ocrDraft, slot),
          ocrSlot: slot,
          unread: isUnreadTrackSlot(ocrDraft, slot),
        }))
      : [],
    kvkkConsent: true,
    botCheckPayload: "payload",
    botCheckResetKey: 0,
    submitting: false,
    submitError: null,
    staleDeploy: false,
    errorFocusKey: 0,
    onFacultyChange: noop,
    onDepartmentChange: noop,
    onClassYearChange: noop,
    onPersonNameChange: noop,
    onArtistChange: noop,
    onArtistAdd: noop,
    onArtistRemove: noop,
    onTrackTitleChange: noop,
    onTrackArtistChange: noop,
    onTrackAdd: noop,
    onTrackRemove: noop,
    onKvkkChange: noop,
    onBotCheckPayload: noop,
    onBack: noop,
    onSubmit: noop,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ReviewStep, props));
}

/** Metnin HTML'deki hâli: mesajlarda yalnız `&` kaçırılabilir (`“`/`”` olduğu gibi kalır). */
const html = (text: string) => text.replace(/&/g, "&amp;");

function submitButton(markup: string): string {
  const match = /<button type="submit"[^>]*>[^<]*<\/button>/.exec(markup);
  if (!match) throw new Error("Gönder düğmesi bulunamadı.");
  return match[0];
}

/**
 * Engelli gönderim: düğme `aria-disabled` (odaklanabilir, nedeni okunur), doğal
 * `disabled` değil; nedeni yazan uyarıya bağlıdır.
 */
function expectBlockedSubmit(markup: string, noticeId = "review-submit-blocked") {
  const button = submitButton(markup);
  expect(button).toContain('aria-disabled="true"');
  expect(button).not.toContain('disabled=""');
  expect(button).toContain(`aria-describedby="${noticeId}"`);
  expect(markup).toMatch(new RegExp(`<div[^>]*id="${noticeId}"[^>]*tabindex="-1"|<div[^>]*tabindex="-1"[^>]*id="${noticeId}"`));
}

function expectOpenSubmit(markup: string) {
  const button = submitButton(markup);
  expect(button).not.toContain('disabled=""');
  expect(button).not.toContain("aria-disabled=");
}

/** Gönder düğmesinin yanındaki engel uyarısı (kısa nedenler listesi dahil). */
const blockedNotice = (markup: string) =>
  /<div[^>]*data-testid="submit-blocked-notice"[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";

const occurrences = (markup: string, text: string) => markup.split(html(text)).length - 1;

const countInputs = (markup: string, label: RegExp) =>
  [...markup.matchAll(/<input[^>]*>/g)].filter(([tag]) => label.test(tag)).length;

describe("ReviewStep — unread sections stay closed", () => {
  it("leaves a fully read draft submittable, with blanks inside read sections still fillable", () => {
    const markup = render(draft());
    expectOpenSubmit(markup);
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    // Okunan sanatçı bölümünde okunamayan 2. sıra yazılabilir, sona satır eklenebilir.
    expect(countInputs(markup, /aria-label="2\. sanatçı"/)).toBe(1);
    expect(countInputs(markup, /aria-label="1\. sanatçı"/)).toBe(0);
    expect(markup).toContain("+ Sanatçı ekle");
    expect(markup).toContain("+ Şarkı ekle");
    expect(markup).not.toContain('data-testid="artists-unread"');
    expect(markup).not.toContain('data-testid="tracks-unread"');
    expect(markup).not.toContain('data-testid="minutes-unread"');
    expect(markup).not.toContain('data-testid="genre-unread"');
  });

  it("artists unread: no rows, no add button, message shown and submit blocked", () => {
    const markup = render(draft({ topArtists: [] }));
    expect(countInputs(markup, /sanatçı"/)).toBe(0);
    expect(markup).not.toMatch(/aria-label="\d\. sanatçı"/);
    expect(markup).not.toContain("+ Sanatçı ekle");
    expect(markup).toContain('data-testid="artists-unread"');
    expect(markup).toContain(html(ARTISTS_UNREAD_ERROR));
    expect(markup).toContain('data-testid="submit-blocked-notice"');
    expectBlockedSubmit(markup);
  });

  it("artists with only unread slots count as unread: no blank rows to type into", () => {
    const markup = render(draft({ topArtists: [{ value: "", confidence: "high" }, { value: "", confidence: "high" }] }));
    expect(markup).not.toMatch(/aria-label="\d\. sanatçı"/);
    expect(markup).not.toContain("+ Sanatçı ekle");
    expectBlockedSubmit(markup);
  });

  it("tracks unread: no rows, no add button, a note, and submit stays allowed", () => {
    const markup = render(draft({ topTracks: [] }));
    expect(markup).not.toMatch(/aria-label="\d\. şarkı adı"/);
    expect(markup).not.toMatch(/aria-label="\d\. şarkının sanatçısı"/);
    expect(markup).not.toContain("+ Şarkı ekle");
    expect(markup).toContain('data-testid="tracks-unread"');
    expect(markup).toContain(html(TRACKS_UNREAD_NOTE));
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    expectOpenSubmit(markup);
  });

  it("minutes unread: not editable, message shown and submit blocked", () => {
    const markup = render(draft({ minutes: null }));
    expect(markup).not.toMatch(/<input[^>]*id="review-minutes"/);
    expect(markup).not.toMatch(/<input[^>]*name="minutes"/);
    expect(markup).toMatch(/<output[^>]*id="review-minutes"[^>]*data-unread-section="true"/);
    expect(markup).toContain('data-testid="minutes-unread"');
    expect(markup).toContain(html(MINUTES_UNREAD_ERROR));
    expect(markup).toContain('data-testid="submit-blocked-notice"');
    expectBlockedSubmit(markup);
  });

  it("genre unread: not editable, a note, and submit stays allowed", () => {
    const markup = render(draft({ topGenre: null }));
    expect(markup).not.toMatch(/<input[^>]*id="review-genre"/);
    expect(markup).not.toMatch(/<input[^>]*name="topGenre"/);
    expect(markup).toMatch(/<output[^>]*id="review-genre"[^>]*data-unread-section="true"/);
    expect(markup).toContain(html(GENRE_UNREAD_NOTE));
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    expectOpenSubmit(markup);
  });

  it("read minutes and genre stay locked values, never inputs", () => {
    const markup = render(draft());
    expect(markup).toMatch(/<output[^>]*id="review-minutes"[^>]*data-locked="true"/);
    expect(markup).toMatch(/<output[^>]*id="review-genre"[^>]*data-locked="true"/);
    expect(markup).not.toMatch(/<input[^>]*name="(minutes|topGenre)"/);
  });

  it("lists both blockers next to the submit button as short reasons; the long text stays in each section", () => {
    const markup = render(draft({ topArtists: [], minutes: null, topTracks: [], topGenre: null }));
    const notice = blockedNotice(markup);
    // Başlık hem okunamayan hem çelişen bölüme uyar; kısa nedenler altında.
    expect(notice).toContain("Gönderemezsin: zorunlu bilgiler okunamadı ya da görseller birbirini tutmuyor.");
    expect(notice).toContain("<li>Sanatçılar okunamadı</li>");
    expect(notice).toContain("<li>Dakika okunamadı</li>");
    expect(notice).not.toContain(html(ARTISTS_UNREAD_ERROR));
    expect(notice).not.toContain(html(MINUTES_UNREAD_ERROR));
    // Uzun metin yalnız bir kez, bölümün kendi notunda görünür.
    expect(occurrences(markup, ARTISTS_UNREAD_ERROR)).toBe(1);
    expect(occurrences(markup, MINUTES_UNREAD_ERROR)).toBe(1);
    // Tek yol düğmesi üstteki “Görselleri değiştir”dir; mesajlar ona yönlendirir.
    expect(markup.match(/>Görselleri değiştir<\/button>/g)).toHaveLength(1);
    expect(markup).not.toMatch(/<input[^>]*type="text"[^>]*aria-label="\d\. (sanatçı|şarkı adı|şarkının sanatçısı)"/);
  });

  it("never invites typing a missing section in the review copy", () => {
    const markup = render(draft({ topArtists: [], minutes: null, topTracks: [], topGenre: null }), {
      unreadableNotices: ["#1 (a.png) — Wrapped / Recap / Replay kartı algılanamadı"],
    });
    expect(markup).not.toContain("aşağıdan tamamlayabilirsin");
    expect(markup).not.toContain("bakıp yaz");
    expect(markup).not.toContain("yalnızca okunamayan alanları tamamla");
    expect(markup).not.toContain("en az 1 sanatçı gir");
  });
});

describe("ReviewStep — required sections unread because the images disagree", () => {
  const MINUTES_CONFLICT =
    "Görsellerde farklı dakika okundu: #2’de 12.345, #4’te 12.346. Yanlış olan görseli “Görselleri değiştir” ile çıkarıp yeniden okut.";

  it("minutes disagreement names each image and value, and submit stays blocked", () => {
    const markup = render(draft({ minutes: null }), {
      readConflicts: { minutes: [{ image: 2, value: 12_345 }, { image: 4, value: 12_346 }], artistsRead: true, tracksRead: false, genreRead: false },
    });
    const field = /<p[^>]*data-testid="minutes-unread"[\s\S]*?<\/p>/.exec(markup)?.[0] ?? "";
    expect(field).toContain(html(MINUTES_CONFLICT));
    expect(field).not.toContain("Dakika okunamadı");
    const notice = blockedNotice(markup);
    expect(notice).toContain("<li>Dakika görsellerde farklı okundu</li>");
    expect(notice).not.toContain(html(MINUTES_CONFLICT));
    expect(notice).not.toContain("Dakika okunamadı");
    expect(occurrences(markup, MINUTES_CONFLICT)).toBe(1);
    expectBlockedSubmit(markup);
  });

  it("artists disagreement replaces the unread message when an image read an artist", () => {
    const markup = render(draft({ topArtists: [{ value: "", confidence: "high" }] }), {
      readConflicts: { minutes: [], artistsRead: true, tracksRead: false, genreRead: false },
    });
    expect(markup).toContain(html(ARTISTS_CONFLICT_ERROR));
    expect(markup).not.toContain(html(ARTISTS_UNREAD_ERROR));
    expect(blockedNotice(markup)).toContain("<li>Sanatçı listeleri birbirini tutmuyor ya da aynı ad iki sırada okundu</li>");
    expect(occurrences(markup, ARTISTS_CONFLICT_ERROR)).toBe(1);
    expectBlockedSubmit(markup);
  });

  it("keeps the unread messages when nothing disagreed, and read sections show no conflict copy", () => {
    const unread = render(draft({ topArtists: [], minutes: null }));
    expect(unread).toContain(html(ARTISTS_UNREAD_ERROR));
    expect(unread).toContain(html(MINUTES_UNREAD_ERROR));
    const read = render(draft(), {
      readConflicts: { minutes: [{ image: 1, value: 1 }, { image: 2, value: 2 }], artistsRead: true, tracksRead: false, genreRead: false },
    });
    expect(read).not.toContain("Görsellerde farklı dakika okundu");
    expect(read).not.toContain(html(ARTISTS_CONFLICT_ERROR));
    expect(read).not.toContain('data-testid="submit-blocked-notice"');
  });

  it("keeps the unread tracks and genre notes when no image read them", () => {
    const markup = render(draft({ topTracks: [], topGenre: null }), {
      readConflicts: { minutes: [], artistsRead: true, tracksRead: false, genreRead: false },
    });
    expect(markup).toContain(html(TRACKS_UNREAD_NOTE));
    expect(markup).toContain(html(GENRE_UNREAD_NOTE));
  });

  it("tracks and genre disagreement: the notes say so, and submit stays allowed", () => {
    const markup = render(draft({ topTracks: [], topGenre: null }), {
      readConflicts: { minutes: [], artistsRead: true, tracksRead: true, genreRead: true },
    });
    const tracksNote = /<p[^>]*data-testid="tracks-unread"[^>]*>[\s\S]*?<\/p>/.exec(markup)?.[0] ?? "";
    const genreNote = /<p[^>]*data-testid="genre-unread"[^>]*>[\s\S]*?<\/p>/.exec(markup)?.[0] ?? "";
    expect(tracksNote).toContain(html(TRACKS_CONFLICT_NOTE));
    expect(genreNote).toContain(html(GENRE_CONFLICT_NOTE));
    expect(markup).not.toContain(html(TRACKS_UNREAD_NOTE));
    expect(markup).not.toContain(html(GENRE_UNREAD_NOTE));
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    expectOpenSubmit(markup);
  });

  it("read tracks and genre show no conflict note", () => {
    const markup = render(draft(), {
      readConflicts: { minutes: [], artistsRead: true, tracksRead: true, genreRead: true },
    });
    expect(markup).not.toContain(html(TRACKS_CONFLICT_NOTE));
    expect(markup).not.toContain(html(GENRE_CONFLICT_NOTE));
  });
});

describe("ReviewStep — stale tab after a deploy", () => {
  it("shows the reload notice instead of the submit error and keeps submit blocked but focusable", () => {
    const markup = render(draft(), {
      staleDeploy: true,
      submitError: { code: "submit_failed", message: "Gönderim sırasında bağlantı koptu. Tekrar dene." },
    });
    expect(markup).toContain('data-testid="stale-deploy-notice"');
    expect(markup).toContain("Site güncellendi. Devam etmek için sayfayı yenile.");
    expect(markup).toMatch(/<button type="button"[^>]*>Sayfayı yenile<\/button>/);
    // Yenileyince seçilen görseller ve okuma sonuçları gider.
    expect(markup).toContain("Yenileyince seçtiğin görselleri yeniden eklemen gerekecek.");
    expect(markup).not.toContain("bağlantı koptu");
    expectBlockedSubmit(markup, "review-stale-deploy");
  });

  it("shows no reload notice on a current tab", () => {
    const markup = render(draft());
    expect(markup).not.toContain('data-testid="stale-deploy-notice"');
    expectOpenSubmit(markup);
  });
});

describe("ReviewStep — KVKK hint", () => {
  const HINT = "Göndermek için KVKK onay kutusunu işaretle.";

  it("asks for the KVKK box when it is the only thing left", () => {
    const markup = render(draft(), { kvkkConsent: false });
    expect(markup).toContain(HINT);
    // Onay ve bot doğrulaması eksikken düğme doğal olarak kapalıdır (engel uyarısı yok).
    expect(submitButton(markup)).toContain('disabled=""');
    expect(submitButton(markup)).not.toContain("aria-disabled=");
  });

  it("hides the hint once the box is ticked", () => {
    expect(render(draft(), { kvkkConsent: true })).not.toContain(HINT);
  });

  it("hides the hint while required sections block submit, since ticking the box enables nothing", () => {
    for (const ocrDraft of [draft({ topArtists: [] }), draft({ minutes: null })]) {
      const markup = render(ocrDraft, { kvkkConsent: false });
      expect(markup).not.toContain(HINT);
      expectBlockedSubmit(markup);
    }
  });

  it("hides the hint while the stale-deploy notice blocks submit", () => {
    const markup = render(draft(), { kvkkConsent: false, staleDeploy: true });
    expect(markup).not.toContain(HINT);
    expectBlockedSubmit(markup, "review-stale-deploy");
  });
});
