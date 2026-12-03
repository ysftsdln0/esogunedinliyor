import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OcrDraft } from "@/lib/wrapped-read/types";
import {
  ARTISTS_UNREAD_ERROR,
  GENRE_UNREAD_NOTE,
  MINUTES_UNREAD_ERROR,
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

const countInputs = (markup: string, label: RegExp) =>
  [...markup.matchAll(/<input[^>]*>/g)].filter(([tag]) => label.test(tag)).length;

describe("ReviewStep — unread sections stay closed", () => {
  it("leaves a fully read draft submittable, with blanks inside read sections still fillable", () => {
    const markup = render(draft());
    expect(submitButton(markup)).not.toContain('disabled=""');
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
    expect(submitButton(markup)).toContain('disabled=""');
    expect(submitButton(markup)).toContain('aria-describedby="review-submit-blocked"');
  });

  it("artists with only unread slots count as unread: no blank rows to type into", () => {
    const markup = render(draft({ topArtists: [{ value: "", confidence: "high" }, { value: "", confidence: "high" }] }));
    expect(markup).not.toMatch(/aria-label="\d\. sanatçı"/);
    expect(markup).not.toContain("+ Sanatçı ekle");
    expect(submitButton(markup)).toContain('disabled=""');
  });

  it("tracks unread: no rows, no add button, a note, and submit stays allowed", () => {
    const markup = render(draft({ topTracks: [] }));
    expect(markup).not.toMatch(/aria-label="\d\. şarkı adı"/);
    expect(markup).not.toMatch(/aria-label="\d\. şarkının sanatçısı"/);
    expect(markup).not.toContain("+ Şarkı ekle");
    expect(markup).toContain('data-testid="tracks-unread"');
    expect(markup).toContain(html(TRACKS_UNREAD_NOTE));
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    expect(submitButton(markup)).not.toContain('disabled=""');
  });

  it("minutes unread: not editable, message shown and submit blocked", () => {
    const markup = render(draft({ minutes: null }));
    expect(markup).not.toMatch(/<input[^>]*id="review-minutes"/);
    expect(markup).not.toMatch(/<input[^>]*name="minutes"/);
    expect(markup).toMatch(/<output[^>]*id="review-minutes"[^>]*data-unread-section="true"/);
    expect(markup).toContain('data-testid="minutes-unread"');
    expect(markup).toContain(html(MINUTES_UNREAD_ERROR));
    expect(markup).toContain('data-testid="submit-blocked-notice"');
    expect(submitButton(markup)).toContain('disabled=""');
  });

  it("genre unread: not editable, a note, and submit stays allowed", () => {
    const markup = render(draft({ topGenre: null }));
    expect(markup).not.toMatch(/<input[^>]*id="review-genre"/);
    expect(markup).not.toMatch(/<input[^>]*name="topGenre"/);
    expect(markup).toMatch(/<output[^>]*id="review-genre"[^>]*data-unread-section="true"/);
    expect(markup).toContain(html(GENRE_UNREAD_NOTE));
    expect(markup).not.toContain('data-testid="submit-blocked-notice"');
    expect(submitButton(markup)).not.toContain('disabled=""');
  });

  it("read minutes and genre stay locked values, never inputs", () => {
    const markup = render(draft());
    expect(markup).toMatch(/<output[^>]*id="review-minutes"[^>]*data-locked="true"/);
    expect(markup).toMatch(/<output[^>]*id="review-genre"[^>]*data-locked="true"/);
    expect(markup).not.toMatch(/<input[^>]*name="(minutes|topGenre)"/);
  });

  it("lists both blockers next to the submit button when artists and minutes are unread", () => {
    const markup = render(draft({ topArtists: [], minutes: null, topTracks: [], topGenre: null }));
    const notice = /<div[^>]*data-testid="submit-blocked-notice"[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";
    expect(notice).toContain(html(ARTISTS_UNREAD_ERROR));
    expect(notice).toContain(html(MINUTES_UNREAD_ERROR));
    // Tek yol düğmesi üstteki “Görselleri değiştir”dir; mesajlar ona yönlendirir.
    expect(markup.match(/>Görselleri değiştir<\/button>/g)).toHaveLength(1);
    expect(markup).not.toMatch(/<input[^>]*type="text"[^>]*aria-label="\d\. (sanatçı|şarkı adı|şarkının sanatçısı)"/);
  });

  it("never invites typing a missing section in the review copy", () => {
    const markup = render(draft({ topArtists: [], minutes: null, topTracks: [], topGenre: null }), {
      unreadableNotices: ["#1 (a.png) — Wrapped kartı algılanamadı"],
    });
    expect(markup).not.toContain("aşağıdan tamamlayabilirsin");
    expect(markup).not.toContain("bakıp yaz");
    expect(markup).not.toContain("yalnızca okunamayan alanları tamamla");
    expect(markup).not.toContain("en az 1 sanatçı gir");
  });
});
