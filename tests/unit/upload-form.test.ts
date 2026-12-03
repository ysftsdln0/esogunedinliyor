import { describe, expect, it } from "vitest";
import type { OcrDraft } from "@/lib/wrapped-read/types";
import {
  ARTISTS_UNREAD_ERROR,
  EMPTY_ROW_ERROR,
  GENRE_UNREAD_NOTE,
  LOCKED_FIELD_ERROR,
  MINUTES_UNREAD_ERROR,
  REQUIRED_UNREAD_ERROR,
  TRACKS_UNREAD_NOTE,
  UNREAD_GAP_ERROR,
  UNREAD_SLOT_ERROR,
  applyOcrLocks,
  canAddListRows,
  canRemoveTrackRow,
  computeOcrCorrections,
  correctionBaseline,
  isUnreadGapRow,
  lockedArtistValue,
  lockedGenreValue,
  lockedMinutesValue,
  lockedFieldErrorKeys,
  lockedTrackFields,
  readSections,
  remapServerFieldErrors,
  requiredUnreadMessages,
  trackRowHasReadValue,
  validateUploadForm,
  withLockedFieldErrorsAsFormError,
  type OcrSlot,
  type UploadFormArtistValue,
  type UploadFormTrackValue,
  type UploadFormValues,
} from "@/lib/upload-form";
import { defaultDepartmentId, isOtherDepartment, sortDepartments } from "@/lib/departments";
import { MAX_GENRE_LENGTH, MAX_IMAGES, MAX_MINUTES, MAX_NAME_LENGTH, type FacultyOption } from "@/lib/upload-contract";
import { submitSchema } from "@/server/upload";

const department = (id: string, name: string) => ({ id, name, shortName: name });
const VALID_FACULTIES: FacultyOption[] = [
  {
    id: "muhendislik-mimarlik", name: "Mühendislik Mimarlık Fakültesi", shortName: "Mühendislik",
    departments: [
      department("bilgisayar-muhendisligi", "Bilgisayar Mühendisliği"),
      department("muhendislik-mimarlik-diger", "Diğer bölüm"),
    ],
  },
  {
    id: "fen", name: "Fen Fakültesi", shortName: "Fen",
    departments: [department("kimya", "Kimya"), department("fen-diger", "Diğer bölüm")],
  },
  {
    id: "tip", name: "Tıp Fakültesi", shortName: "Tıp",
    departments: [department("tip", "Tıp"), department("tip-diger", "Diğer bölüm")],
  },
];

/** Öğrencinin sonradan eklediği satırlar (OCR yuvası yok). */
function addedArtists(names: readonly string[]): UploadFormArtistValue[] {
  return names.map((value) => ({ value, ocrSlot: null }));
}

function addedTracks(rows: readonly { title: string; artist: string }[]): UploadFormTrackValue[] {
  return rows.map((row) => ({ ...row, ocrSlot: null }));
}

/** `[ocrSlot, value]` çiftlerinden sanatçı satırları. */
function artistRows(rows: readonly [OcrSlot, string][]): UploadFormArtistValue[] {
  return rows.map(([ocrSlot, value]) => ({ value, ocrSlot }));
}

function trackRows(rows: readonly [OcrSlot, string, string][]): UploadFormTrackValue[] {
  return rows.map(([ocrSlot, title, artist]) => ({ title, artist, ocrSlot }));
}

/** Taslağı hiç dokunmadan forma döker (arayüzün OCR sonrası ilk hali). */
function untouchedRows(draft: OcrDraft) {
  return {
    artists: draft.topArtists.map((item, slot) => ({ value: item.value, ocrSlot: slot })),
    tracks: draft.topTracks.map((item, slot) => ({
      title: item.title,
      artist: item.artist ?? "",
      ocrSlot: slot,
    })),
  };
}

function baseForm(overrides: Partial<UploadFormValues> = {}): UploadFormValues {
  return {
    firstName: "",
    lastName: "",
    facultyId: "muhendislik-mimarlik",
    departmentId: "bilgisayar-muhendisligi",
    classYear: "3",
    // Yuva 0 görselden okundu (kilitli); 2. sanatçıyı öğrenci okunan sıranın ardına ekledi.
    artists: [{ value: "Kuzey Rüzgarı", ocrSlot: 0 }, ...addedArtists(["Mavi İstasyon"])],
    tracks: trackRows([[0, "Gece Feneri", "Kuzey Rüzgarı"]]),
    kvkkConsent: true,
    botCheckPayload: "eyJjaGFsbGVuZ2UiOnt9fQ==",
    ocrDraft: readDraft(),
    ...overrides,
  };
}

/** Dört bölümün de okunduğu en küçük taslak: 1 sanatçı, 1 şarkı, dakika ve tür kilitli. */
function readDraft(overrides: Partial<OcrDraft> = {}): OcrDraft {
  return sampleDraft({
    topArtists: [{ value: "Kuzey Rüzgarı", confidence: "high" }],
    topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    ...overrides,
  });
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

/**
 * Kartları tanınan ama hiçbir değeri okunmayan taslak: hiçbir bölüm yazılamaz,
 * sanatçı ve dakika eksik olduğu için gönderim engellenir.
 */
function blankDraft(): OcrDraft {
  return sampleDraft({ topArtists: [], topTracks: [], minutes: null, topGenre: null, year: null });
}

describe("computeOcrCorrections", () => {
  it("counts every field the student filled on a blank draft", () => {
    expect(
      computeOcrCorrections(blankDraft(), {
        topArtists: [{ value: "Başka Sanatçı", ocrSlot: null }],
        topTracks: [{ title: "Şarkı", artist: "Başka Sanatçı", ocrSlot: null }],
        minutes: 1000,
        topGenre: null,
      }),
    ).toBe(4);
  });

  it("returns 0 when submitted values match OcrDraft with no edits", () => {
    const draft = sampleDraft({
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: artistRows([
            [0, "Kuzey Rüzgarı"],
            [1, "Mavi İstasyon"],
            [2, "Gölge Atölyesi"],
          ]),
          topTracks: trackRows([[0, "Gece Feneri", "Kuzey Rüzgarı"]]),
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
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
          topArtists: artistRows([
            [0, "Kuzey Rüzgarı"],
            [1, "Mavi İstasyon (Düzeltildi)"],
            [2, "Gölge Atölyesi"],
          ]),
          topTracks: trackRows([
            [0, "Gece Feneri", "Kuzey Rüzgarı"],
            [1, "Yağmur Şarkısı", "Mavi İstasyon"],
          ]),
          minutes: 48280,
          topGenre: "Anadolu Rock",
        },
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
    // artists swapped (slot0 +1, slot1 +1) + 1 added (+1) = +3
    // track removed: slot0 title (+1), slot0 artist (+1) = +2
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: artistRows([
            [1, "İki"],
            [0, "Bir"],
            [null, "Üç"],
          ]),
          topTracks: [],
          minutes: 12000,
          topGenre: "Indie Pop",
        },
      ),
    ).toBe(7);
  });

  it("matches rows by OCR slot: a removed row costs 1, the rows below it shifting up cost nothing", () => {
    const draft = sampleDraft({
      topArtists: ["A", "B", "C", "D", "E"].map((value) => ({ value, confidence: "high" as const })),
      topTracks: [],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: artistRows([
            [0, "A"],
            [2, "C"],
            [3, "D"],
            [4, "E"],
          ]),
          topTracks: [],
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
      ),
    ).toBe(1);
  });

  it("does not count OCR rows as moved when a student-added row is inserted between them", () => {
    const draft = sampleDraft({
      topArtists: ["A", "B"].map((value) => ({ value, confidence: "high" as const })),
      topTracks: [],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: artistRows([
            [0, "A"],
            [null, "Yeni"],
            [1, "B"],
          ]),
          topTracks: [],
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
      ),
    ).toBe(1);
  });

  it("counts every OCR slot whose relative order changed (last moved to first = 5)", () => {
    const draft = sampleDraft({
      topArtists: ["A", "B", "C", "D", "E"].map((value) => ({ value, confidence: "high" as const })),
      topTracks: [],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: artistRows([
            [4, "E"],
            [0, "A"],
            [1, "B"],
            [2, "C"],
            [3, "D"],
          ]),
          topTracks: [],
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
      ),
    ).toBe(5);
  });

  it("counts an edited and moved slot once per field, and a moved track slot as two fields", () => {
    const draft = sampleDraft({
      topArtists: [],
      topTracks: [
        { title: "T1", artist: "A1", confidence: "high" },
        { title: "T2", artist: "A2", confidence: "high" },
      ],
    });
    expect(
      computeOcrCorrections(
        draft,
        {
          topArtists: [{ value: "Yeni", ocrSlot: null }],
          topTracks: trackRows([
            [1, "T2 düzeltildi", "A2"],
            [0, "T1", "A1"],
          ]),
          minutes: 48275,
          topGenre: "Anadolu Rock",
        },
      ),
    ).toBe(5);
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
        topArtists: addedArtists(["A1", "A2", "A3", "A4", "A5"]),
        topTracks: addedTracks([
          { title: "T1", artist: "A1" },
          { title: "T2", artist: "A2" },
          { title: "T3", artist: "A3" },
          { title: "T4", artist: "A4" },
          { title: "T5", artist: "A5" },
        ]),
        minutes: 50000,
        topGenre: "Rock",
      },
    );
    expect(corrections).toBe(17);
  });

  it("clamps to MAX_OCR_CORRECTIONS when every OCR row is replaced by a student-added one", () => {
    const names = ["A1", "A2", "A3", "A4", "A5"];
    const draft = sampleDraft({
      topArtists: names.map((value) => ({ value, confidence: "high" as const })),
      topTracks: names.map((name) => ({ title: `T ${name}`, artist: name, confidence: "high" as const })),
      minutes: null,
      topGenre: null,
    });
    const corrections = computeOcrCorrections(
      draft,
      {
        topArtists: addedArtists(names.map((name) => `Yeni ${name}`)),
        topTracks: addedTracks(names.map((name) => ({ title: `Yeni T ${name}`, artist: `Yeni ${name}` }))),
        minutes: 50000,
        topGenre: "Rock",
      },
    );
    expect(corrections).toBe(20);
  });
});

describe("validateUploadForm — OCR empty (unread) rank slots", () => {
  // Parser okunamayan sırayı boş, düşük güvenli yuvayla bırakır: dizi indeksi = sıra.
  const draft = sampleDraft({
    recognizedCards: ["top_artists", "top_tracks"],
    minutes: { value: 100, confidence: "high" },
    topGenre: null,
    topArtists: [
      { value: "Kanye West", confidence: "high" },
      { value: "", confidence: "low" },
      { value: "Yung Ouzo", confidence: "high" },
      { value: "Drake", confidence: "high" },
      { value: "Motive", confidence: "high" },
    ],
    topTracks: [
      { title: "A", artist: "X", confidence: "high" },
      { title: "", artist: null, confidence: "low" },
      { title: "C", artist: "Z", confidence: "high" },
    ],
  });

  function ocrForm(rows: Pick<UploadFormValues, "artists" | "tracks">): UploadFormValues {
    return baseForm({
      ocrDraft: draft,
      ...rows,
    });
  }

  it("blocks an untouched draft with a field error on each unread row (no silent rank shift)", () => {
    const res = validateUploadForm(ocrForm(untouchedRows(draft)), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid_input");
    // İkisinin de ardından görselden okunan sıra var: silinemez, doldurulmalı.
    expect(res.error.fieldErrors).toEqual({
      "topArtists.1": UNREAD_GAP_ERROR,
      "topTracks.1.title": UNREAD_GAP_ERROR,
    });
  });

  it("offers removal (not just filling) for a trailing unread row", () => {
    const trailing = sampleDraft({
      topArtists: [
        { value: "Kanye West", confidence: "high" },
        { value: "", confidence: "low" },
      ],
      topTracks: [
        { title: "A", artist: "X", confidence: "high" },
        { title: "", artist: null, confidence: "low" },
      ],
    });
    const res = validateUploadForm(
      baseForm({
        ocrDraft: trailing,
        // Elle eklenen satır sondaki okunamayan satırı "ara" satıra çevirmez.
        artists: [...untouchedRows(trailing).artists, { value: "Elle Eklenen", ocrSlot: null }],
        tracks: untouchedRows(trailing).tracks,
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({
      "topArtists.1": UNREAD_SLOT_ERROR,
      "topTracks.1.title": UNREAD_SLOT_ERROR,
    });
  });

  it("treats a draft whose only artist slot is unread as an unread artist section", () => {
    const lone = readDraft({ topArtists: [{ value: "", confidence: "low" }] });
    expect(readSections(lone).artists).toBe(false);
    const res = validateUploadForm(
      baseForm({ ocrDraft: lone, ...untouchedRows(lone) }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    // Okunamayan tek yuva doldurulamaz: satır yok sayılır, bölüm düzeyi mesaj yeniden okutmayı söyler.
    expect(res.error.message).toBe(REQUIRED_UNREAD_ERROR);
    expect(res.error.fieldErrors).toEqual({ topArtists: ARTISTS_UNREAD_ERROR });
  });

  it("keeps ranks intact when unread rows are filled and counts each filled field once", () => {
    const res = validateUploadForm(
      ocrForm({
        artists: artistRows([
          [0, "Kanye West"],
          [1, "Jefe"],
          [2, "Yung Ouzo"],
          [3, "Drake"],
          [4, "Motive"],
        ]),
        tracks: trackRows([
          [0, "A", "X"],
          [1, "B", "Y"],
          [2, "C", "Z"],
        ]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topArtists).toEqual(["Kanye West", "Jefe", "Yung Ouzo", "Drake", "Motive"]);
    expect(res.payload.topTracks.map((track) => track.title)).toEqual(["A", "B", "C"]);
    // 1 sanatçı alanı + 1 şarkının adı ve sanatçısı (2 alan).
    expect(res.payload.ocrCorrections).toBe(3);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("lets the user remove unread rows (later ranks move up) and counts only the removed slots", () => {
    const res = validateUploadForm(
      ocrForm({
        artists: artistRows([
          [0, "Kanye West"],
          [2, "Yung Ouzo"],
          [3, "Drake"],
          [4, "Motive"],
        ]),
        tracks: trackRows([
          [0, "A", "X"],
          [2, "C", "Z"],
        ]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topArtists).toEqual(["Kanye West", "Yung Ouzo", "Drake", "Motive"]);
    expect(res.payload.topTracks.map((track) => track.title)).toEqual(["A", "C"]);
    // Silinen sanatçı yuvası (1 alan) + silinen şarkı yuvası (2 alan); kayan satırlar sayılmaz.
    expect(res.payload.ocrCorrections).toBe(3);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("asks for the artist when only the title of an unread track row is filled", () => {
    const rows = untouchedRows(draft);
    const res = validateUploadForm(
      ocrForm({
        artists: rows.artists.map((row) => (row.ocrSlot === 1 ? { ...row, value: "Jefe" } : row)),
        tracks: rows.tracks.map((row) => (row.ocrSlot === 1 ? { ...row, title: "B" } : row)),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({ "topTracks.1.artist": "Bu alan boş olamaz." });
  });

  it("reports the unread error at the row's current index after it was moved", () => {
    const res = validateUploadForm(
      ocrForm({
        artists: artistRows([
          [0, "Kanye West"],
          [2, "Yung Ouzo"],
          [1, ""],
          [3, "Drake"],
          [4, "Motive"],
        ]),
        tracks: trackRows([
          [0, "A", "X"],
          [1, "B", "Y"],
          [2, "C", "Z"],
        ]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({ "topArtists.2": UNREAD_GAP_ERROR });
  });
});

function validPayload() {
  const res = validateUploadForm(baseForm(), VALID_FACULTIES);
  if (!res.ok) throw new Error("Geçerli form bekleniyordu.");
  return res.payload;
}

describe("department helpers", () => {
  it("sorts by Turkish name with the catch-all last and preselects single-programme faculties", () => {
    const sorted = sortDepartments([
      department("fen-diger", "Diğer bölüm"),
      department("istatistik", "İstatistik"),
      department("biyoloji", "Biyoloji"),
      department("fizik", "Fizik"),
    ]);
    expect(sorted.map(({ id }) => id)).toEqual(["biyoloji", "fizik", "istatistik", "fen-diger"]);
    expect(isOtherDepartment("fen-diger")).toBe(true);
    expect(isOtherDepartment("fizik")).toBe(false);
    expect(defaultDepartmentId([department("tip", "Tıp"), department("tip-diger", "Diğer bölüm")])).toBe("tip");
    expect(defaultDepartmentId(sorted)).toBe("");
    expect(defaultDepartmentId([])).toBe("");
  });
});

describe("validateUploadForm — parity with server submitSchema", () => {
  it("accepts a payload built on a read draft and matches server submitSchema", () => {
    const res = validateUploadForm(baseForm(), VALID_FACULTIES);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.entryMethod).toBe("ocr");
    expect(res.payload.minutes).toBe(48275);
    expect(res.payload.topGenre).toBe("Anadolu Rock");
    // Yalnız okunan sıranın ardına eklenen sanatçı öğrenciden geldi.
    expect(res.payload.ocrCorrections).toBe(1);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
    // Elle giriş kapalı: şema `manual` yöntemini kabul etmez.
    expect(submitSchema.safeParse({ ...res.payload, entryMethod: "manual" }).success).toBe(false);
  });

  it("accepts a valid OCR payload and computes ocrCorrections", () => {
    const draft = sampleDraft({
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    const res = validateUploadForm(
      baseForm({
        ocrDraft: draft,
        // Yalnız düşük güvenli 1. yuva düzenlenebilir; o düzeltme sayılır.
        artists: artistRows([
          [0, "Kuzey Rüzgarı"],
          [1, "Mavi Durak"],
          [2, "Gölge Atölyesi"],
        ]),
        tracks: trackRows([[0, "Gece Feneri", "Kuzey Rüzgarı"]]),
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

  it("rejects invalid faculty, blank rows, duplicate artists/tracks, missing track artist, punctuation-only names, and overlong strings", () => {
    const res = validateUploadForm(
      baseForm({
        facultyId: "unknown",
        artists: addedArtists(["Tarkan", "  ", "TARKAN", "!!!"]),
        tracks: addedTracks([
          { title: "Şarkı 1", artist: "" },
          { title: "Şarkı 2", artist: "Sanatçı 2" },
          { title: "şarkı 2", artist: "sanatçı 2" },
          { title: "x".repeat(MAX_NAME_LENGTH + 1), artist: "Sanatçı 4" },
        ]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid_input");
    expect(res.error.fieldErrors).toMatchObject({
      facultyId: "Geçerli bir fakülte seç.",
      "topArtists.1": EMPTY_ROW_ERROR,
      "topArtists.2": "Bu sanatçı listede zaten var.",
      "topArtists.3": "Geçerli bir ad gir.",
      "topTracks.0.artist": "Bu alan boş olamaz.",
      "topTracks.2.title": "Bu şarkı listede zaten var.",
      "topTracks.3.title": `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`,
    });
  });

  it("requires a department from the selected faculty, with the server's messages", () => {
    const empty = validateUploadForm(baseForm({ departmentId: "" }), VALID_FACULTIES);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.fieldErrors).toEqual({ departmentId: "Bölüm seç." });
    expect(submitSchema.safeParse({ ...validPayload(), departmentId: "" }).error?.issues[0])
      .toMatchObject({ path: ["departmentId"], message: "Bölüm seç." });

    // Başka fakültenin bölümü (Fen'in Kimya'sı) Mühendislik seçiliyken geçersiz.
    const otherFaculty = validateUploadForm(baseForm({ departmentId: "kimya" }), VALID_FACULTIES);
    expect(otherFaculty.ok).toBe(false);
    if (!otherFaculty.ok) expect(otherFaculty.error.fieldErrors).toEqual({ departmentId: "Geçerli bir bölüm seç." });

    const unknown = validateUploadForm(baseForm({ departmentId: "astroloji" }), VALID_FACULTIES);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.fieldErrors?.departmentId).toBe("Geçerli bir bölüm seç.");

    const tooLong = validateUploadForm(baseForm({ departmentId: "x".repeat(65) }), VALID_FACULTIES);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error.fieldErrors?.departmentId).toBe("Geçerli bir bölüm seç.");

    const other = validateUploadForm(baseForm({ departmentId: "muhendislik-mimarlik-diger" }), VALID_FACULTIES);
    expect(other.ok).toBe(true);
    if (other.ok) expect(other.payload.departmentId).toBe("muhendislik-mimarlik-diger");
  });

  it("checks department membership only when the faculty is valid, like the server", () => {
    // Sunucu fakülte bulunamayınca yalnızca fakülte hatası döner; bölüm denetimine geçmez.
    const unknownFaculty = validateUploadForm(baseForm({ facultyId: "unknown" }), VALID_FACULTIES);
    expect(unknownFaculty.ok).toBe(false);
    if (!unknownFaculty.ok) expect(unknownFaculty.error.fieldErrors).toEqual({ facultyId: "Geçerli bir fakülte seç." });

    const emptyFaculty = validateUploadForm(baseForm({ facultyId: "" }), VALID_FACULTIES);
    expect(emptyFaculty.ok).toBe(false);
    if (!emptyFaculty.ok) expect(emptyFaculty.error.fieldErrors).toEqual({ facultyId: "Fakülte seç." });

    // Boş bölüm şema hatasıdır; sunucu da fakülteden bağımsız olarak iki alanı birlikte bildirir.
    const bothEmpty = validateUploadForm(baseForm({ facultyId: "", departmentId: "" }), VALID_FACULTIES);
    expect(bothEmpty.ok).toBe(false);
    if (!bothEmpty.ok) expect(bothEmpty.error.fieldErrors).toEqual({ facultyId: "Fakülte seç.", departmentId: "Bölüm seç." });
    expect(submitSchema.safeParse({ ...validPayload(), facultyId: "", departmentId: "" }).error?.issues.map(({ path }) => path))
      .toEqual([["facultyId"], ["departmentId"]]);
  });

  it("rejects a read artist section submitted without any artist row", () => {
    // Arayüz kilitli satırı sildirmez; yük yine de aynı kurala uyar.
    const emptyArtists = validateUploadForm(
      baseForm({ artists: addedArtists(["", "   "]) }),
      VALID_FACULTIES,
    );
    expect(emptyArtists.ok).toBe(false);
    if (!emptyArtists.ok) {
      expect(emptyArtists.error.fieldErrors).toEqual({
        topArtists: "En az bir sanatçı olmalı.",
        "topArtists.0": EMPTY_ROW_ERROR,
        "topArtists.1": EMPTY_ROW_ERROR,
      });
    }
  });

  it("moves out-of-range read minutes and genre to the locked form-level error", () => {
    const cases: [OcrDraft["minutes"], string][] = [
      [{ value: MAX_MINUTES + 1, confidence: "high" }, `Dakika en fazla ${MAX_MINUTES.toLocaleString("tr-TR")} olabilir.`],
      [{ value: 12.5, confidence: "high" }, "Dakika tam sayı olmalı."],
      [{ value: -5, confidence: "high" }, "Dakika 0'dan küçük olamaz."],
    ];
    for (const [minutes] of cases) {
      const res = validateUploadForm(
        baseForm({
          ocrDraft: readDraft({ minutes, topGenre: { value: "a".repeat(MAX_GENRE_LENGTH + 1), confidence: "high" } }),
        }),
        VALID_FACULTIES,
      );
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      // Okunan değer yazılarak düzeltilemez: hata form düzeyine taşınır, alan kilitli kalır.
      expect(res.error.message).toBe(LOCKED_FIELD_ERROR);
      expect(res.error.fieldErrors).toEqual({});
    }
  });

  it("rejects student-added blank rows instead of silently dropping them", () => {
    const res = validateUploadForm(
      baseForm({
        artists: addedArtists(["", "Sanatçı 1"]),
        tracks: addedTracks([
          { title: "", artist: "" },
          { title: "Şarkı 1", artist: "Sanatçı 1" },
        ]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({
      "topArtists.0": EMPTY_ROW_ERROR,
      "topTracks.0.title": EMPTY_ROW_ERROR,
    });
  });

  it("maps submitted indices 1:1 to UI rows and remaps server field errors", () => {
    const res = validateUploadForm(
      baseForm({
        artists: addedArtists(["Sanatçı 1", "Sanatçı 2"]),
        tracks: addedTracks([{ title: "Şarkı 1", artist: "Sanatçı 1" }]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.artistIndexMap).toEqual([0, 1]);
    expect(res.trackIndexMap).toEqual([0]);
    expect(
      remapServerFieldErrors(
        { "topArtists.0": "Hata A", "topTracks.0.artist": "Hata T", minutes: "Hata M" },
        [1],
        [2],
      ),
    ).toEqual({
      "topArtists.1": "Hata A",
      "topTracks.2.artist": "Hata T",
      minutes: "Hata M",
    });
  });
});

describe("OCR field locks", () => {
  const draft = sampleDraft({
    topArtists: [
      { value: "Kuzey  Rüzgarı", confidence: "high" },
      { value: "Mavi İstasyon", confidence: "low" },
      { value: "", confidence: "low" },
    ],
    topTracks: [
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Yağmur Şarkısı", artist: null, confidence: "high" },
      { title: "Sis", artist: "Gölge", confidence: "low" },
      { title: "", artist: null, confidence: "low" },
    ],
    minutes: { value: 48275, confidence: "high" },
    topGenre: { value: "Anadolu Rock", confidence: "low" },
  });

  it("locks only confidently read, non-empty fields", () => {
    expect(lockedArtistValue(draft, 0)).toBe("Kuzey Rüzgarı");
    expect(lockedArtistValue(draft, 1)).toBeNull(); // düşük güven
    expect(lockedArtistValue(draft, 2)).toBeNull(); // okunamadı
    expect(lockedArtistValue(draft, null)).toBeNull(); // elle eklenen satır
    expect(lockedArtistValue(null, 0)).toBeNull(); // taslak yok

    expect(lockedTrackFields(draft, 0)).toEqual({ title: "Gece Feneri", artist: "Kuzey Rüzgarı" });
    // Ad net okundu, sanatçı okunamadı: yalnız sanatçı düzenlenebilir.
    expect(lockedTrackFields(draft, 1)).toEqual({ title: "Yağmur Şarkısı", artist: null });
    expect(lockedTrackFields(draft, 2)).toEqual({ title: null, artist: null });
    expect(lockedTrackFields(draft, 3)).toEqual({ title: null, artist: null });

    expect(lockedMinutesValue(draft)).toBe(48275);
    expect(lockedMinutesValue({ ...draft, minutes: { value: 1, confidence: "low" } })).toBeNull();
    expect(lockedMinutesValue({ ...draft, minutes: null })).toBeNull();
    expect(lockedGenreValue(draft)).toBeNull();
    expect(lockedGenreValue({ ...draft, topGenre: { value: "Rock", confidence: "high" } })).toBe("Rock");
  });

  it("allows adding rows after the OCR rows of a read section until the list is full", () => {
    expect(canAddListRows([{ ocrSlot: 0 }, { ocrSlot: 1 }, { ocrSlot: 2 }], true)).toBe(true);
    expect(canAddListRows([{ ocrSlot: 0 }, { ocrSlot: null }], true)).toBe(true);
    expect(canAddListRows([0, 1, 2, 3, 4].map((ocrSlot) => ({ ocrSlot })), true)).toBe(false);
    expect(
      canAddListRows([{ ocrSlot: 0 }, { ocrSlot: 1 }, { ocrSlot: 2 }, { ocrSlot: null }, { ocrSlot: null }], true),
    ).toBe(false);
  });

  it("never allows adding rows to a section that was not read", () => {
    expect(canAddListRows([], false)).toBe(false);
    expect(canAddListRows([{ ocrSlot: null }], false)).toBe(false);
  });

  it("submits student-added rows appended after OCR-read ranks unlocked and in order", () => {
    const partial = sampleDraft({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high" },
        { value: "Mavi İstasyon", confidence: "high" },
        { value: "Gölge Atölyesi", confidence: "high" },
      ],
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    const res = validateUploadForm(
      baseForm({
        ocrDraft: partial,
        artists: [
          ...untouchedRows(partial).artists,
          { value: "Sarı Tramvay", ocrSlot: null },
          { value: "Akşam Vapuru", ocrSlot: null },
        ],
        tracks: [
          ...untouchedRows(partial).tracks,
          { title: "Kış Güneşi", artist: "Sarı Tramvay", ocrSlot: null },
        ],
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topArtists).toEqual([
      "Kuzey Rüzgarı",
      "Mavi İstasyon",
      "Gölge Atölyesi",
      "Sarı Tramvay",
      "Akşam Vapuru",
    ]);
    expect(res.payload.topTracks[1]).toEqual({ title: "Kış Güneşi", artist: "Sarı Tramvay" });
    // Eklenen her dolu alan 1 düzeltme: 2 sanatçı + 1 şarkının adı ve sanatçısı.
    expect(res.payload.ocrCorrections).toBe(4);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("blocks removing an unread row only while an OCR-read row follows it", () => {
    const rows = [{ ocrSlot: 0 }, { ocrSlot: 1 }, { ocrSlot: 2 }, { ocrSlot: null }];
    expect(isUnreadGapRow(rows, 1, true)).toBe(true);
    expect(isUnreadGapRow(rows, 1, false)).toBe(false);
    // Ardından yalnız elle eklenen satır var: sondaki okunamayan satır sayılır.
    expect(isUnreadGapRow(rows, 2, true)).toBe(false);
    expect(isUnreadGapRow(rows, 3, true)).toBe(false);
  });

  it("never removes a track row that has any read field, title or artist", () => {
    const partial = sampleDraft({
      topTracks: [
        { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
        { title: "Yağmur Şarkısı", artist: null, confidence: "high" },
        { title: "", artist: "Gölge", confidence: "high" },
        { title: "Sis", artist: "Gölge", confidence: "low" },
      ],
    });
    const rows = [
      { ocrSlot: 0, unread: false },
      { ocrSlot: 1, unread: false },
      { ocrSlot: 2, unread: false },
      { ocrSlot: 3, unread: false },
      { ocrSlot: null, unread: false },
    ];

    // İki alan da okundu.
    expect(trackRowHasReadValue(partial, 0)).toBe(true);
    expect(canRemoveTrackRow(partial, rows, 0)).toBe(false);
    // Ad okundu, sanatçı okunamadı.
    expect(trackRowHasReadValue(partial, 1)).toBe(true);
    expect(canRemoveTrackRow(partial, rows, 1)).toBe(false);
    // Ad boş, sanatçı okundu.
    expect(trackRowHasReadValue(partial, 2)).toBe(true);
    expect(canRemoveTrackRow(partial, rows, 2)).toBe(false);
    // Hiçbir alan kilitli değil (düşük güven) ve ardından okunan sıra yok.
    expect(trackRowHasReadValue(partial, 3)).toBe(false);
    expect(canRemoveTrackRow(partial, rows, 3)).toBe(true);
    // Elle eklenen satır.
    expect(trackRowHasReadValue(partial, null)).toBe(false);
    expect(canRemoveTrackRow(partial, rows, 4)).toBe(true);
    // Var olmayan satır.
    expect(canRemoveTrackRow(partial, rows, 5)).toBe(false);
  });

  it("keeps unread gap rows undeletable and unread trailing rows removable", () => {
    const gapped = sampleDraft({
      topTracks: [
        { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
        { title: "", artist: null, confidence: "high" },
        { title: "Sis", artist: "Gölge", confidence: "high" },
        { title: "", artist: null, confidence: "high" },
      ],
    });
    const rows = [
      { ocrSlot: 0, unread: false },
      { ocrSlot: 1, unread: true },
      { ocrSlot: 2, unread: false },
      { ocrSlot: 3, unread: true },
      { ocrSlot: null, unread: false },
    ];
    expect(canRemoveTrackRow(gapped, rows, 1)).toBe(false);
    expect(canRemoveTrackRow(gapped, rows, 3)).toBe(true);
    expect(canRemoveTrackRow(gapped, rows, 4)).toBe(true);
  });

  it("pins locked fields to the draft in the submitted payload, keeping editable fields", () => {
    const values = baseForm({
      ocrDraft: draft,
      artists: artistRows([
        [0, "Değiştirilmiş"],
        [1, "Mavi Durak"],
        [2, "Jefe"],
      ]),
      tracks: trackRows([
        [0, "Başka", "Başkası"],
        [1, "Başka Ad", "Mavi İstasyon"],
        [2, "Sis Düzeltildi", "Gölge"],
        [3, "Dördüncü", "Kuzey Rüzgarı"],
      ]),
    });

    const locked = applyOcrLocks(values);
    expect(locked.artists.map((row) => row.value)).toEqual(["Kuzey Rüzgarı", "Mavi Durak", "Jefe"]);
    expect(locked.tracks.map((row) => [row.title, row.artist])).toEqual([
      ["Gece Feneri", "Kuzey Rüzgarı"],
      ["Yağmur Şarkısı", "Mavi İstasyon"],
      ["Sis Düzeltildi", "Gölge"],
      ["Dördüncü", "Kuzey Rüzgarı"],
    ]);

    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topArtists).toEqual(["Kuzey Rüzgarı", "Mavi Durak", "Jefe"]);
    expect(res.payload.topTracks[0]).toEqual({ title: "Gece Feneri", artist: "Kuzey Rüzgarı" });
    expect(res.payload.minutes).toBe(48275);
    // Tür yalnız düşük güvenle okundu (kilitli değil): yazılamaz, boş gönderilir.
    expect(res.payload.topGenre).toBeNull();
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });
});

describe("read (locked) values are never unlocked by validation errors", () => {
  // İki satır da görselden okundu; `normalizeName` "(feat. …)" ekini atar, ikisi aynı şarkı sayılır.
  // Temizleme ve birleştirme bunu üretmez; burada emniyet ağı sınanır.
  const draft = sampleDraft({
    topArtists: [
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "Mavi İstasyon", confidence: "high" },
    ],
    topTracks: [
      { title: "Gece (feat. Ada)", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Gece", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Sis", artist: "Gölge", confidence: "high" },
    ],
    minutes: { value: 48275, confidence: "high" },
    topGenre: { value: "Anadolu Rock", confidence: "high" },
  });

  function ocrForm(overrides: Partial<UploadFormValues> = {}, from: OcrDraft = draft): UploadFormValues {
    return baseForm({
      ocrDraft: from,
      ...untouchedRows(from),
      ...overrides,
    });
  }

  it("puts the duplicate error on the editable unread slot, never on the later locked artist", () => {
    // Yuva 0 okunamadı (boş, düzenlenebilir); yuva 1 kilitli. Öğrenci yuva 0'a aynı adı yazar.
    const unreadFirst = sampleDraft({
      topArtists: [
        { value: "", confidence: "high" },
        { value: "Mavi İstasyon", confidence: "high" },
      ],
      topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" }],
    });
    const values = ocrForm({ artists: artistRows([[0, "mavi istasyon"], [1, "Mavi İstasyon"]]) }, unreadFirst);
    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toBe("Bazı alanlar geçersiz. İşaretli alanları düzelt.");
    expect(res.error.fieldErrors).toEqual({ "topArtists.0": "Bu sanatçı listede zaten var." });
    expect(lockedFieldErrorKeys(values, res.error.fieldErrors)).toEqual([]);
    // Kilitli satır kilitli kalır.
    expect(lockedArtistValue(unreadFirst, 1)).toBe("Mavi İstasyon");
  });

  it("puts a track duplicate on the editable artist when the row's title is locked", () => {
    // Özet kartı: başlıklar okundu, sanatçılar yok. Yuva 1'in başlığı kilitli, sanatçısı boş.
    const titlesOnly = sampleDraft({
      topTracks: [
        { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
        { title: "Gece Feneri", artist: null, confidence: "high" },
      ],
    });
    const values = ocrForm({
      tracks: trackRows([[0, "Gece Feneri", "Kuzey Rüzgarı"], [1, "Gece Feneri", "kuzey rüzgarı"]]),
    }, titlesOnly);
    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({ "topTracks.1.artist": "Bu şarkı listede zaten var." });
  });

  it("puts a track duplicate on the editable student-added row, not the earlier fully locked row", () => {
    const values = ocrForm({
      tracks: [...untouchedRows(draft).tracks.filter((row) => row.ocrSlot !== 1), ...addedTracks([{ title: "Sis", artist: "Gölge" }])],
    });
    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.fieldErrors).toEqual({ "topTracks.2.title": "Bu şarkı listede zaten var." });
  });

  it("puts a track duplicate on the earlier editable row, keeping the later fully read row as anchor", () => {
    // Yuva 0 okunamadı (boş, düzenlenebilir); yuva 1 tamamen okundu. Öğrenci yuva 0'a aynı şarkıyı yazar.
    const unreadFirst = sampleDraft({
      topTracks: [
        { title: "", artist: null, confidence: "high" },
        { title: "Sis", artist: "Gölge", confidence: "high" },
      ],
    });
    const values = ocrForm({ tracks: trackRows([[0, "sis", "gölge"], [1, "Sis", "Gölge"]]) }, unreadFirst);
    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).not.toBe(LOCKED_FIELD_ERROR);
    expect(res.error.fieldErrors).toEqual({ "topTracks.0.title": "Bu şarkı listede zaten var." });
    expect(lockedFieldErrorKeys(values, res.error.fieldErrors)).toEqual([]);
  });

  it("turns a conflict between two locked values into a form-level error without unlocking", () => {
    const res = validateUploadForm(ocrForm(), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid_input");
    expect(res.error.message).toBe(LOCKED_FIELD_ERROR);
    // Mesaj elle girişe değil, kontrol ekranındaki "Görselleri değiştir" düğmesine yönlendirir.
    expect(LOCKED_FIELD_ERROR).toContain("“Görselleri değiştir”");
    expect(LOCKED_FIELD_ERROR).not.toMatch(/elle gir|kendin yaz/i);
    expect(res.error.fieldErrors).toEqual({});
    // Kilitli değerler hâlâ kilitli; düzenleme taslağa geri sabitlenir.
    expect(lockedTrackFields(draft, 1)).toEqual({ title: "Gece", artist: "Kuzey Rüzgarı" });
    const edited = untouchedRows(draft).tracks.map((row) => (row.ocrSlot === 1 ? { ...row, title: "Başka" } : row));
    expect(applyOcrLocks(ocrForm({ tracks: edited })).tracks[1].title).toBe("Gece");
  });

  it("keeps the later-row rule for duplicates between rows the student added", () => {
    // Öğrencinin eklediği satırlar kilitsizdir; satır hatası sonraki satırda gösterilir.
    const added = validateUploadForm(
      baseForm({ tracks: addedTracks([{ title: "Gece (feat. Ada)", artist: "Kuzey Rüzgarı" }, { title: "Gece", artist: "Kuzey Rüzgarı" }]) }),
      VALID_FACULTIES,
    );
    expect(added.ok).toBe(false);
    if (added.ok) return;
    expect(added.error.fieldErrors).toEqual({ "topTracks.1.title": "Bu şarkı listede zaten var." });
  });

  it("maps server field errors on locked fields to a form-level error by OCR slot, keeping editable ones", () => {
    // UI indeksi 0 → yuva 1 (kilitli). Kilitsiz alan hatası yerinde kalır.
    const values = ocrForm({
      artists: artistRows([
        [1, "Mavi İstasyon"],
        [0, "Kuzey Rüzgarı"],
        [null, "Elle Eklenen"],
      ]),
    });
    const serverErrors = {
      "topArtists.0": "Sunucu hatası",
      "topArtists.2": "Elle eklenen hata",
      minutes: "Dakika en fazla …",
      topGenre: "En fazla …",
      "topTracks.2.artist": "Sunucu hatası",
    };
    expect(lockedFieldErrorKeys(values, serverErrors)).toEqual([
      "topArtists.0", "minutes", "topGenre", "topTracks.2.artist",
    ]);
    const error = withLockedFieldErrorsAsFormError(values, {
      code: "invalid_input", message: "Bazı alanlar geçersiz.", fieldErrors: serverErrors,
    });
    expect(error).toEqual({
      code: "invalid_input",
      message: LOCKED_FIELD_ERROR,
      fieldErrors: { "topArtists.2": "Elle eklenen hata" },
    });
    // Kilitler değişmedi.
    expect(lockedArtistValue(draft, 1)).toBe("Mavi İstasyon");
    expect(lockedMinutesValue(draft)).toBe(48275);
    expect(lockedGenreValue(draft)).toBe("Anadolu Rock");
  });

  it("leaves errors on editable fields, unknown rows or student-added rows unchanged", () => {
    const lowDraft = sampleDraft();
    const values = baseForm({
      ocrDraft: lowDraft,
      ...untouchedRows(lowDraft),
    });
    // 2. sanatçı düşük güvenli (düzenlenebilir); 2. şarkının sanatçısı okunamadı.
    const fieldErrors = {
      "topArtists.1": "x",
      "topTracks.1.artist": "x",
      "topArtists.9": "x",
      topArtists: "x",
      facultyId: "x",
    };
    expect(lockedFieldErrorKeys(values, fieldErrors)).toEqual([]);
    const error = { code: "invalid_input" as const, message: "m", fieldErrors };
    expect(withLockedFieldErrorsAsFormError(values, error)).toBe(error);
    expect(
      lockedFieldErrorKeys(baseForm({ ocrDraft: blankDraft() }), { "topArtists.0": "x", minutes: "x" }),
    ).toEqual([]);
    expect(lockedFieldErrorKeys(values, undefined)).toEqual([]);
  });
});

describe("unread sections stay closed", () => {
  it("reports which sections were read from the merged draft", () => {
    expect(readSections(readDraft())).toEqual({ artists: true, tracks: true, minutes: true, genre: true });
    expect(readSections(blankDraft())).toEqual({ artists: false, tracks: false, minutes: false, genre: false });
    expect(readSections(null)).toEqual({ artists: false, tracks: false, minutes: false, genre: false });
    // Yalnız boş (okunamayan) yuvalar bölümü okunmuş saymaz.
    expect(
      readSections(
        readDraft({
          topArtists: [{ value: "  ", confidence: "high" }],
          topTracks: [{ title: "", artist: null, confidence: "high" }],
        }),
      ),
    ).toMatchObject({ artists: false, tracks: false });
    // Şarkının yalnız sanatçısı okunsa da bölüm okunmuştur.
    expect(readSections(readDraft({ topTracks: [{ title: "", artist: "Gölge", confidence: "high" }] })).tracks).toBe(true);
    // Okunan bir sanatçı yuvası, önündeki okunamayan yuvaya rağmen bölümü açar.
    expect(
      readSections(
        readDraft({
          topArtists: [
            { value: "", confidence: "high" },
            { value: "Mavi İstasyon", confidence: "high" },
          ],
        }),
      ).artists,
    ).toBe(true);
  });

  it("lists only the required unread sections as submit blockers", () => {
    expect(requiredUnreadMessages(readSections(readDraft()))).toEqual([]);
    expect(requiredUnreadMessages(readSections(readDraft({ topTracks: [], topGenre: null })))).toEqual([]);
    expect(requiredUnreadMessages(readSections(readDraft({ topArtists: [] })))).toEqual([ARTISTS_UNREAD_ERROR]);
    expect(requiredUnreadMessages(readSections(readDraft({ minutes: null })))).toEqual([MINUTES_UNREAD_ERROR]);
    expect(requiredUnreadMessages(readSections(blankDraft()))).toEqual([ARTISTS_UNREAD_ERROR, MINUTES_UNREAD_ERROR]);
  });

  it("blocks submission when artists were not read, ignoring any typed artist rows", () => {
    const res = validateUploadForm(
      baseForm({
        ocrDraft: readDraft({ topArtists: [] }),
        artists: addedArtists(["Elle Yazılan 1", "Elle Yazılan 2"]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid_input");
    expect(res.error.message).toBe(REQUIRED_UNREAD_ERROR);
    expect(res.error.fieldErrors).toEqual({ topArtists: ARTISTS_UNREAD_ERROR });
  });

  it("submits without tracks when tracks were not read, dropping any typed track rows", () => {
    const values = baseForm({
      ocrDraft: readDraft({ topTracks: [] }),
      tracks: addedTracks([{ title: "Elle Yazılan", artist: "Kuzey Rüzgarı" }]),
    });
    expect(applyOcrLocks(values).tracks).toEqual([]);
    const res = validateUploadForm(values, VALID_FACULTIES);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topTracks).toEqual([]);
    expect(res.trackIndexMap).toEqual([]);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("blocks submission when minutes were not read; minutes can never be typed", () => {
    const res = validateUploadForm(baseForm({ ocrDraft: readDraft({ minutes: null }) }), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toBe(REQUIRED_UNREAD_ERROR);
    expect(res.error.fieldErrors).toEqual({ minutes: MINUTES_UNREAD_ERROR });
  });

  it("submits a null genre when the genre was not read; genre can never be typed", () => {
    const res = validateUploadForm(baseForm({ ocrDraft: readDraft({ topGenre: null }) }), VALID_FACULTIES);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.topGenre).toBeNull();
    expect(res.payload.minutes).toBe(48275);
    expect(submitSchema.safeParse(res.payload).success).toBe(true);
  });

  it("reports both required sections at once when neither was read", () => {
    const res = validateUploadForm(baseForm({ ocrDraft: blankDraft(), artists: [], tracks: [] }), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toBe(REQUIRED_UNREAD_ERROR);
    expect(res.error.fieldErrors).toEqual({ topArtists: ARTISTS_UNREAD_ERROR, minutes: MINUTES_UNREAD_ERROR });
  });

  it("keeps the usual form-level message when only typeable fields are invalid", () => {
    const res = validateUploadForm(baseForm({ facultyId: "" }), VALID_FACULTIES);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toBe("Bazı alanlar geçersiz. İşaretli alanları düzelt.");
  });

  it("points every unread message to “Görselleri değiştir”, never to typing", () => {
    for (const message of [ARTISTS_UNREAD_ERROR, TRACKS_UNREAD_NOTE, MINUTES_UNREAD_ERROR, GENRE_UNREAD_NOTE, REQUIRED_UNREAD_ERROR]) {
      expect(message).toContain("“Görselleri değiştir”");
      expect(message).toContain("yeniden okut");
      expect(message).not.toMatch(/\byaz\b|\belle\b|\bgir\b/i);
    }
  });

  it("tells the student to remove a blurry or wrong image, or one of five, since adding a card alone may not help", () => {
    for (const message of [ARTISTS_UNREAD_ERROR, TRACKS_UNREAD_NOTE, MINUTES_UNREAD_ERROR, GENRE_UNREAD_NOTE, REQUIRED_UNREAD_ERROR]) {
      expect(message).toContain("bulanık ya da yanlış bir görsel varsa onu");
      expect(message).toContain(`${MAX_IMAGES} görsel seçiliyse gereksiz birini önce çıkar`);
    }
  });

  it("names both cards that carry the top genre", () => {
    expect(GENRE_UNREAD_NOTE).toContain("özet ya da top tür kartının");
  });

  it("counts an untouched submit with unread tracks as 0 corrections, even with blank track slots in the draft", () => {
    // Okunamayan, çelişen ya da tekrar eden okumalar taslakta boş yuva bırakır; bölüm okunmamıştır.
    const blankTrack = { title: "", artist: null, confidence: "high" as const };
    const ocrDraft = readDraft({ topTracks: Array.from({ length: 5 }, () => ({ ...blankTrack })) });
    expect(readSections(ocrDraft).tracks).toBe(false);
    // Arayüz okunmayan bölüme satır açmaz; satır gelse de `applyOcrLocks` atar.
    for (const tracks of [[], untouchedRows(ocrDraft).tracks]) {
      const res = validateUploadForm(
        baseForm({ ocrDraft, artists: untouchedRows(ocrDraft).artists, tracks }),
        VALID_FACULTIES,
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.payload.topTracks).toEqual([]);
      expect(res.payload.ocrCorrections).toBe(0);
    }
  });

  it("keeps counting corrections in a read track section", () => {
    const ocrDraft = readDraft({
      topTracks: [
        { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
        { title: "", artist: null, confidence: "high" },
      ],
    });
    const res = validateUploadForm(
      baseForm({
        ocrDraft,
        artists: untouchedRows(ocrDraft).artists,
        tracks: trackRows([[0, "Gece Feneri", "Kuzey Rüzgarı"], [1, "Sahil Yolu", "Mavi İstasyon"]]),
      }),
      VALID_FACULTIES,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.ocrCorrections).toBe(2);
  });

  it("counts unread sections as untouched in the correction baseline, artists included", () => {
    const blankArtist = { value: "", confidence: "high" as const };
    const blankTrack = { title: "", artist: null, confidence: "high" as const };
    const ocrDraft = readDraft({
      topArtists: [{ ...blankArtist }, { ...blankArtist }, { ...blankArtist }],
      topTracks: [{ ...blankTrack }, { ...blankTrack }],
    });
    const baseline = correctionBaseline(ocrDraft);
    expect(baseline.topArtists).toEqual([]);
    expect(baseline.topTracks).toEqual([]);
    // Okunmayan bölümlerin satırları gönderime girmez.
    const { artists, tracks } = applyOcrLocks(baseForm({ ocrDraft, ...untouchedRows(ocrDraft) }));
    expect(artists).toEqual([]);
    expect(tracks).toEqual([]);
    expect(
      computeOcrCorrections(baseline, {
        topArtists: artists,
        topTracks: tracks,
        minutes: 48275,
        topGenre: "Anadolu Rock",
      }),
    ).toBe(0);
    // Okunan bölümler olduğu gibi kalır.
    const read = readDraft();
    expect(correctionBaseline(read)).toEqual(read);
  });
});
