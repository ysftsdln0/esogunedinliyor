import { describe, expect, it } from "vitest";
import type { OcrDraft } from "@/lib/ocr/types";
import {
  computeOcrCorrections,
  moveItem,
  remapServerFieldErrors,
  validateUploadForm,
  type UploadFormValues,
} from "@/lib/upload-form";
import { MAX_GENRE_LENGTH, MAX_MINUTES, MAX_NAME_LENGTH } from "@/lib/upload-contract";
import { submitSchema } from "@/server/upload";

const VALID_FACULTIES = new Set(["muhendislik-mimarlik", "fen", "tip"]);

function baseForm(overrides: Partial<UploadFormValues> = {}): UploadFormValues {
  return {
    facultyId: "muhendislik-mimarlik",
    classYear: "3",
    artists: ["Kuzey Rüzgarı", "Mavi İstasyon"],
    tracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı" }],
    minutesInput: "48275",
    topGenre: "Anadolu Rock",
    kvkkConsent: true,
    botCheckPayload: "eyJjaGFsbGVuZ2UiOnt9fQ==",
    entryMethod: "manual",
    ocrDraft: null,
    ...overrides,
  };
}

function sampleDraft(overrides: Partial<OcrDraft> = {}): OcrDraft {
  return {
    topArtists: [
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "Mavi İstasyon", confidence: "low" },
      { value: "Gölge Atölyesi", confidence: "high" },
    ],
    topTracks: [
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Yağmur Şarkısı", artist: null, confidence: "low" },
    ],
    minutes: { value: 48275, confidence: "high" },
    topGenre: { value: "Anadolu Rock", confidence: "high" },
    year: 2026,
    recognizedCards: ["top_artists", "top_tracks", "minutes", "top_genre"],
    unreadableImages: [],
    ...overrides,
  };
}

describe("computeOcrCorrections", () => {
  it("returns 0 for manual entries regardless of draft", () => {
    expect(
      computeOcrCorrections(
        sampleDraft(),
        {
          topArtists: ["Başka Sanatçı"],
          topTracks: [],
          minutes: 1000,
          topGenre: null,
        },
        "manual",
      ),
    ).toBe(0);
  });

  it("returns 0 when submitted values match OcrDraft with no edits", () => {
    const draft = sampleDraft({
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon", "Gölge Atölyesi"],
          topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı" }],
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
        "ocr",
      ),
    ).toBe(0);
  });

  it("counts edited fields and fields filled from empty", () => {
    const draft = sampleDraft();
    // 1) edit artist #2, 2) fill missing artist on track #2, 3) change minutes
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon (Düzeltildi)", "Gölge Atölyesi"],
          topTracks: [
            { title: "Gece Feneri", artist: "Kuzey Rüzgarı" },
            { title: "Yağmur Şarkısı", artist: "Mavi İstasyon" },
          ],
          minutes: 48280,
          topGenre: "Anadolu Rock",
        },
        "ocr",
      ),
    ).toBe(3);
  });

  it("counts newly added artists, removed tracks, filled minutes/genre from null, and reorders", () => {
    const draft = sampleDraft({
      minutes: null,
      topGenre: null,
      topArtists: [
        { value: "Bir", confidence: "high" },
        { value: "İki", confidence: "high" },
      ],
      topTracks: [{ title: "Eski Şarkı", artist: "Bir", confidence: "low" }],
    });
    // minutes: null->12000 (+1)
    // topGenre: null->"Indie Pop" (+1)
    // artists swapped + 1 added: slot0 (+1), slot1 (+1), slot2 (+1) = +3
    // track removed: slot0 title (+1), slot0 artist (+1) = +2
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: ["İki", "Bir", "Üç"],
          topTracks: [],
          minutes: 12000,
          topGenre: "Indie Pop",
        },
        "ocr",
      ),
    ).toBe(7);
  });

  it("never exceeds MAX_OCR_CORRECTIONS (17 max editable slots <= 20)", () => {
    const draft = sampleDraft({
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
    });
    const corrections = computeOcrCorrections(
      draft,
      {
        topArtists: ["A1", "A2", "A3", "A4", "A5"],
        topTracks: [
          { title: "T1", artist: "A1" },
          { title: "T2", artist: "A2" },
          { title: "T3", artist: "A3" },
          { title: "T4", artist: "A4" },
          { title: "T5", artist: "A5" },
        ],
        minutes: 50000,
        topGenre: "Rock",
      },
      "ocr",
    );
    expect(corrections).toBe(17);
  });
});

describe("validateUploadForm — parity with server submitSchema", () => {
  it("accepts a valid manual payload and matches server submitSchema", () => {
    const res = validateUploadForm(baseForm(), VALID_FACULTIES);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.entryMethod).toBe("manual");
    expect(res.payload.ocrCorrections).toBe(0);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("accepts a valid OCR payload and computes ocrCorrections", () => {
    const draft = sampleDraft({
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    const res = validateUploadForm(
      baseForm({
        entryMethod: "ocr",
        ocrDraft: draft,
        artists: ["Kuzey Rüzgarı", "Mavi İstasyon", "Yeni Sanatçı"],
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.entryMethod).toBe("ocr");
    expect(res.payload.ocrCorrections).toBe(1);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("rejects missing KVKK consent before field validation", () => {
    const res = validateUploadForm(baseForm({ kvkkConsent: false }), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("consent_required");
  });

  it("rejects a missing bot-check payload", () => {
    const res = validateUploadForm(baseForm({ botCheckPayload: "" }), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("bot_check_failed");
  });

  it("rejects invalid faculty, minutes bounds, duplicate artists/tracks, missing track artist, punctuation-only names, and overlong strings", () => {
    const res = validateUploadForm(
      baseForm({
        facultyId: "unknown",
        minutesInput: String(MAX_MINUTES + 1),
        topGenre: "a".repeat(MAX_GENRE_LENGTH + 1),
        artists: ["Tarkan", "  ", "TARKAN", "!!!"],
        tracks: [
          { title: "Şarkı 1", artist: "" },
          { title: "Şarkı 2", artist: "Sanatçı 2" },
          { title: "şarkı 2", artist: "sanatçı 2" },
          { title: "x".repeat(MAX_NAME_LENGTH + 1), artist: "Sanatçı 4" },
        ],
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid_input");
    expect(res.error.fieldErrors).toMatchObject({
      facultyId: "Geçerli bir fakülte seç.",
      minutes: `Dakika en fazla ${MAX_MINUTES.toLocaleString("tr-TR")} olabilir.`,
      topGenre: `En fazla ${MAX_GENRE_LENGTH} karakter olabilir.`,
      "topArtists.2": "Bu sanatçı listede zaten var.",
      "topArtists.3": "Geçerli bir ad gir.",
      "topTracks.0.artist": "Bu alan boş olamaz.",
      "topTracks.2.title": "Bu şarkı listede zaten var.",
      "topTracks.3.title": `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`,
    });
  });

  it("rejects empty artists and non-integer or negative minutes", () => {
    const emptyArtists = validateUploadForm(
      baseForm({ artists: ["", "   "], minutesInput: "12.5" }),
      VALID_FACULTIES,
    );
    expect(emptyArtists.ok).toBe(false);
    if (!emptyArtists.ok) {
      expect(emptyArtists.error.fieldErrors?.topArtists).toBe("En az bir sanatçı gir.");
      expect(emptyArtists.error.fieldErrors?.["topArtists.0"]).toBe("Bu alan boş olamaz.");
      expect(emptyArtists.error.fieldErrors?.minutes).toBe("Dakika tam sayı olmalı.");
    }

    const negMinutes = validateUploadForm(baseForm({ minutesInput: "-5" }), VALID_FACULTIES);
    expect(negMinutes.ok).toBe(false);
    if (!negMinutes.ok) {
      expect(negMinutes.error.fieldErrors?.minutes).toBe("Dakika 0'dan küçük olamaz.");
    }
  });

  it("ignores completely blank track rows and remaps server indices accurately", () => {
    const res = validateUploadForm(
      baseForm({
        artists: ["", "Sanatçı 1"],
        tracks: [
          { title: "", artist: "" },
          { title: "Şarkı 1", artist: "Sanatçı 1" },
        ],
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.artistIndexMap).toEqual([1]);
    expect(res.trackIndexMap).toEqual([1]);
    expect(
      remapServerFieldErrors(
        { "topArtists.0": "Hata A", "topTracks.0.artist": "Hata T", minutes: "Hata M" },
        res.artistIndexMap,
        res.trackIndexMap,
      ),
    ).toEqual({
      "topArtists.1": "Hata A",
      "topTracks.1.artist": "Hata T",
      minutes: "Hata M",
    });
  });
});

describe("moveItem", () => {
  it("moves items without mutating the source array", () => {
    const src = ["a", "b", "c"];
    expect(moveItem(src, 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(src, 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(src, 0, -1)).toEqual(["a", "b", "c"]);
    expect(src).toEqual(["a", "b", "c"]);
  });
});
