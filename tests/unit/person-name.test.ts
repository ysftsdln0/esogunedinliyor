import { describe, expect, it } from "vitest";
import {
  MAX_PERSON_NAME_INPUT_LENGTH, MAX_PERSON_NAME_LENGTH, parsePersonName, type PersonNameField,
} from "@/lib/person-name";
import { validatePersonNames, validateUploadForm, type UploadFormValues } from "@/lib/upload-form";
import type { FacultyOption } from "@/lib/upload-contract";
import { submitSchema } from "@/server/upload";

const FACULTIES: FacultyOption[] = [{
  id: "fen", name: "Fen Fakültesi", shortName: "Fen",
  departments: [{ id: "kimya", name: "Kimya", shortName: "Kimya" }],
}];

function form(overrides: Partial<UploadFormValues> = {}): UploadFormValues {
  return {
    firstName: "",
    lastName: "",
    facultyId: "fen",
    departmentId: "kimya",
    classYear: "",
    artists: [{ value: "Kuzey Rüzgarı", ocrSlot: 0 }],
    tracks: [],
    kvkkConsent: true,
    botCheckPayload: "payload",
    ocrDraft: {
      topArtists: [{ value: "Kuzey Rüzgarı", confidence: "high" }],
      topTracks: [],
      minutes: { value: 1200, confidence: "high" },
      topGenre: null,
      year: null,
      recognizedCards: ["top_artists", "minutes"],
      unreadableImages: [],
    },
    ...overrides,
  };
}

const ok = (raw: string | null | undefined, field: PersonNameField = "firstName") => {
  const result = parsePersonName(raw, field);
  if (!result.ok) throw new Error(`beklenmeyen ret: ${result.message}`);
  return result.value;
};
const rejected = (raw: string, field: PersonNameField = "firstName") => {
  const result = parsePersonName(raw, field);
  if (result.ok) throw new Error(`beklenmeyen kabul: ${raw}`);
  return result.message;
};

describe("parsePersonName", () => {
  it("treats missing, empty and whitespace-only values as no name", () => {
    expect(ok(null)).toBeNull();
    expect(ok(undefined)).toBeNull();
    expect(ok("")).toBeNull();
    expect(ok("   ")).toBeNull();
  });

  it("trims, collapses inner spaces and normalizes to NFC", () => {
    expect(ok("  Ayşe   Nur  ")).toBe("Ayşe Nur");
    const decomposed = "Şeyma"; // "Ş" birleşik işaretle (NFD)
    expect(ok(decomposed)).toBe("Şeyma");
    expect(ok(decomposed)).toHaveLength(5);
  });

  it("accepts Turkish and other letters, apostrophes and hyphens", () => {
    for (const name of ["Çağrı", "İLKNUR", "Ğülşen Öykü", "O'Neil", "D’Angelo", "Öztürk-İnce", "José", "Zoë"]) {
      expect(ok(name)).toBe(name);
    }
  });

  it("enforces the length limit in code points after normalization", () => {
    expect(ok("Ç".repeat(MAX_PERSON_NAME_LENGTH))).toHaveLength(MAX_PERSON_NAME_LENGTH);
    expect(rejected("Ç".repeat(MAX_PERSON_NAME_LENGTH + 1))).toBe("Ad en fazla 50 karakter olabilir.");
    expect(rejected("a".repeat(MAX_PERSON_NAME_INPUT_LENGTH + 1), "lastName")).toBe("Soyad en fazla 50 karakter olabilir.");
    // Yalnızca boşluk sıkıştırmasıyla sınırın altına inen değer kabul edilir.
    expect(ok(`${"a".repeat(25)}${" ".repeat(20)}${"b".repeat(24)}`)).toHaveLength(50);
  });

  it("rejects control, zero-width and bidi characters", () => {
    for (const raw of ["Ali\nVeli", "Ali\tVeli", "Ali\u0000", "Al​i", "‮ilA", "Ali\u007F"]) {
      expect(rejected(raw)).toBe("Ad geçersiz bir karakter içeriyor.");
    }
  });

  it("rejects digits, links and e-mail addresses", () => {
    expect(rejected("Ali2")).toBe("Ad rakam içeremez.");
    expect(rejected("٣ Ali", "lastName")).toBe("Soyad rakam içeremez.");
    for (const raw of ["https://ornek.com", "www.ornek", "ali@ornek", "ornek.com"]) {
      expect(rejected(raw)).toBe("Ad bağlantı veya e-posta içeremez.");
    }
  });

  it("rejects other punctuation, symbols and emoji", () => {
    for (const raw of ["Ali!", "<script>", "Ali_Veli", "Ali 🎵", "Ali.", "A/B"]) {
      expect(rejected(raw)).toBe("Ad yalnızca harf, boşluk, kesme işareti (') ve tire (-) içerebilir.");
    }
  });

  it("requires a letter at both ends", () => {
    for (const raw of ["-Ali", "Ali-", "'", "- -", "Ali'"]) {
      expect(rejected(raw)).toBe("Ad harfle başlamalı ve harfle bitmeli.");
    }
  });
});

describe("optional name — client/server parity", () => {
  it("validates first and last name independently", () => {
    expect(validatePersonNames({ firstName: "Ali", lastName: "" })).toEqual({ errors: {}, firstName: "Ali", lastName: null });
    expect(validatePersonNames({ firstName: "", lastName: "Kaya" })).toEqual({ errors: {}, firstName: null, lastName: "Kaya" });
    expect(validatePersonNames({ firstName: "Ali1", lastName: "Kaya!" }).errors).toEqual({
      firstName: "Ad rakam içeremez.",
      lastName: "Soyad yalnızca harf, boşluk, kesme işareti (') ve tire (-) içerebilir.",
    });
  });

  it("sends normalized names or null in the payload and the server accepts the same values", () => {
    const named = validateUploadForm(form({ firstName: "  Şeyma ", lastName: "Öztürk-İnce" }), FACULTIES);
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    expect(named.payload).toMatchObject({ firstName: "Şeyma", lastName: "Öztürk-İnce" });
    expect(submitSchema.parse(named.payload)).toMatchObject({ firstName: "Şeyma", lastName: "Öztürk-İnce" });

    const anonymous = validateUploadForm(form(), FACULTIES);
    expect(anonymous.ok).toBe(true);
    if (!anonymous.ok) return;
    expect(anonymous.payload).toMatchObject({ firstName: null, lastName: null });
    expect(submitSchema.parse(anonymous.payload)).toMatchObject({ firstName: null, lastName: null });
  });

  it("reports the same per-field Turkish errors on both sides", () => {
    const values = { firstName: "Ali​", lastName: "x".repeat(51) };
    const client = validateUploadForm(form(values), FACULTIES);
    expect(client.ok).toBe(false);
    if (client.ok) return;
    const anonymous = validateUploadForm(form(), FACULTIES);
    if (!anonymous.ok) throw new Error("geçerli form reddedildi");
    const server = submitSchema.safeParse({ ...anonymous.payload, ...values });
    expect(server.success).toBe(false);
    const serverErrors = Object.fromEntries(server.error?.issues.map((issue) => [issue.path.join("."), issue.message]) ?? []);
    expect(client.error.fieldErrors).toEqual({
      firstName: "Ad geçersiz bir karakter içeriyor.",
      lastName: "Soyad en fazla 50 karakter olabilir.",
    });
    expect(serverErrors).toEqual(client.error.fieldErrors);
  });

  it("keeps older clients that omit the fields working", () => {
    const anonymous = validateUploadForm(form(), FACULTIES);
    if (!anonymous.ok) throw new Error("geçerli form reddedildi");
    const legacy: Record<string, unknown> = { ...anonymous.payload };
    delete legacy.firstName;
    delete legacy.lastName;
    expect(submitSchema.parse(legacy)).toMatchObject({ firstName: null, lastName: null });
    expect(submitSchema.safeParse({ ...legacy, firstName: 42 }).success).toBe(false);
  });
});
