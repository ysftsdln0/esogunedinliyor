import { describe, expect, it, vi } from "vitest";
import {
  acceptTrack, artistPartsNorm, baseTrackTitle, findCatalogTrack, hasTrailingEllipsis, sameSpacelessTitle, sameTitleNumbers,
  stripTrailingEllipsis, trackMatchRank, trigramSimilarity, type TrackSearcher,
} from "../../src/server/canonical";
import { normalizeName } from "../../src/server/normalize";
import {
  createSpotifyCatalog, mockCatalog, type CatalogLookup, type CatalogTrack, type TrackSearch,
} from "../../src/server/spotify";

function track(title: string, artists: string[], spotifyId = "t1"): CatalogTrack {
  return { spotifyId, title, primaryArtist: artists[0] ?? null, artists, imageUrl: `https://i.scdn.co/image/${spotifyId}` };
}

function query(title: string, artist: string) {
  return { title, titleNorm: normalizeName(title), artist, artistNorm: normalizeName(artist) };
}

const accepts = (title: string, artist: string, item: CatalogTrack) => acceptTrack(query(title, artist), item);

describe("acceptTrack", () => {
  /**
   * Üretimde eşleşmeyen 13 gerçek satır: kullanıcının girdiği başlık/sanatçı ve
   * Spotify'ın (market=TR) doğru sonucu, sanatçılar API sırasıyla.
   */
  const production: [title: string, artist: string, spotifyTitle: string, spotifyArtists: string[]][] = [
    ["ANNE OĞLUN...", "Şam Edis", "ANNE OĞLUN RAPSTAR", ["Şam", "EDIS"]],
    ["Aşkizi", "Uğur Akyürek", "Aşk İzi", ["Uğur Akyürek"]],
    ["Fam", "Motive, Uzi, Muti", "Fam", ["UZI", "Motive", "Muti"]],
    ["It's Up", "Drake, Young Thug, 21 Savage", "It's Up (feat. Young Thug & 21 Savage)", ["Drake", "Young Thug", "21 Savage"]],
    ["Mertel Kasetçilik", "Kayra", "Mertel Kasetçilik", ["Farazi", "Kayra"]],
    ["muamma", "LilZey", "muamma - ulubatlı", ["Lil Zey"]],
    ["NAFİLE", "ERAY067, Mansur", "NAFİLE", ["ERAY067", "Mansur"]],
    ["otelden otele", "Motive Pango", "otelden otele", ["Motive", "Pango"]],
    ["Rodman Dennis", "Motive, Uzi, Jeyjey, Glam", "Rodman Dennis", ["UZI", "Motive", "JEYJEY", "Glam"]],
    ["Şeytanınla Yüzleşmek", "Şam, Laçin", "Şeytanınla Yüzleşmek", ["Şam", "Laçin"]],
    ["SIKINTILIŞEY", "Şam", "SIKINTILI1ŞEY", ["Şam", "Orchi"]],
    ["Trap House", "Motive, Uzi", "Trap House", ["UZI", "Motive"]],
    ["XTRA", "Khontksr, Metth", "XTRA", ["Khontkar", "Metth"]],
  ];

  it.each(production)("accepts the production row %s / %s", (title, artist, spotifyTitle, spotifyArtists) => {
    expect(accepts(title, artist, track(spotifyTitle, spotifyArtists))).toBe(true);
  });

  it("accepts the user's input when title and primary artist match", () => {
    expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse", ["Sezen Aksu"]))).toBe(true);
    expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse", ["SEZEN AKSU"]))).toBe(true);
    expect(accepts("September", "Earth, Wind & Fire", track("September", ["Earth, Wind & Fire"]))).toBe(true);
  });

  it("accepts the full Wrapped credit line or any credited artist", () => {
    const itsUp = track("It's Up (feat. Young Thug & 21 Savage)", ["Drake", "Young Thug", "21 Savage"]);
    expect(accepts("It's Up", "Drake & 21 Savage", itsUp)).toBe(true);
    expect(accepts("It's Up", "Drake x 21 Savage", itsUp)).toBe(true);
    expect(accepts("It's Up", "Drake", itsUp)).toBe(true);
    // Ayraç listede yok: yalnızca tüm künyeyle karşılaştırma yakalar.
    expect(accepts("It's Up", "Drake / Young Thug / 21 Savage", itsUp)).toBe(true);
    // Birincil olmayan, künyede adı geçen sanatçı da kabul edilir.
    expect(accepts("It's Up", "Young Thug", itsUp)).toBe(true);
  });

  it("accepts a user title that is the core of Spotify's title", () => {
    expect(accepts("muamma", "Lil Zey", track("muamma - ulubatlı", ["Lil Zey"]))).toBe(true);
    expect(accepts("Song", "Artist", track("Song - Remastered 2011", ["Artist"]))).toBe(true);
  });

  describe("variant guard", () => {
    it("rejects remix, sped-up, karaoke and similar versions the user did not type", () => {
      expect(accepts("Fam", "Motive", track("Fam - Remix", ["Motive"]))).toBe(false);
      expect(accepts("Fam", "Motive", track("Fam (Motive RMX)", ["Motive"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song (Sped Up)", ["Artist"]))).toBe(false);
      expect(accepts("Antidepresan", "Mabel Matiz", track("Antidepresan - Speed Up", ["Mabel Matiz"]))).toBe(false);
      expect(accepts("Antidepresan", "Mabel Matiz", track("Antidepresan (Hızlandırılmış)", ["Mabel Matiz"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song - Slowed + Reverb", ["Artist"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song [Nightcore]", ["Artist"]))).toBe(false);
      expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse - Karaoke Version", ["Sezen Aksu"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song (Instrumental)", ["Artist"]))).toBe(false);
      expect(accepts("Şarkı", "Artist", track("Şarkı - Enstrümantal", ["Artist"]))).toBe(false);
      expect(accepts("Şarkı", "Artist", track("Şarkı (Yavaşlatılmış)", ["Artist"]))).toBe(false);
      // `normalizeName` `(feat. …)` sonrasını atar; sürüm sözcüğü yine de görülür.
      expect(accepts("Fam", "Motive", track("Fam (feat. UZI) - Remix", ["Motive", "UZI"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song feat. X Remix", ["Artist", "X"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song ft. X (Sped Up)", ["Artist", "X"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song (SpedUp)", ["Artist"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song - Remixed", ["Artist"]))).toBe(false);
      expect(accepts("Song", "Artist", track("Song (Speedup Version)", ["Artist"]))).toBe(false);
    });

    it("accepts a variant the user typed, including a synonym", () => {
      expect(accepts("Fam - Remix", "Motive", track("Fam - Remix", ["Motive"]))).toBe(true);
      expect(accepts("Song (Slowed)", "Artist", track("Song - Slowed", ["Artist"]))).toBe(true);
      expect(accepts("Antidepresan (Speed Up)", "Mabel Matiz", track("Antidepresan - Sped Up", ["Mabel Matiz"]))).toBe(true);
      expect(accepts("Song (Remix)", "Artist", track("Song - Remixed", ["Artist"]))).toBe(true);
      expect(accepts("Song (Sped Up)", "Artist", track("Song (SpedUp)", ["Artist"]))).toBe(true);
      expect(accepts("Song feat. X Remix", "Artist", track("Song feat. X Remix", ["Artist", "X"]))).toBe(true);
    });

    it("keeps live, acoustic, remastered and other dash suffixes", () => {
      expect(accepts("muamma", "Lil Zey", track("muamma - ulubatlı", ["Lil Zey"]))).toBe(true);
      expect(accepts("Song", "Artist", track("Song - Remastered 2011", ["Artist"]))).toBe(true);
      expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse - Canlı", ["Sezen Aksu"]))).toBe(true);
      expect(accepts("Song", "Artist", track("Song (Acoustic)", ["Artist"]))).toBe(true);
    });

    it("matches keywords as whole words only", () => {
      expect(accepts("Remixtape", "Artist", track("Remixtape", ["Artist"]))).toBe(true);
      expect(accepts("Karaokeci", "Artist", track("Karaokeci - Live", ["Artist"]))).toBe(true);
    });
  });

  describe("number tokens", () => {
    it("rejects titles that differ only in their numbers", () => {
      expect(accepts("Yalnızlık 1", "Artist", track("Yalnızlık 2", ["Artist"]))).toBe(false);
      expect(accepts("Yalnızlık", "Artist", track("Yalnızlık 2", ["Artist"]))).toBe(false);
      expect(accepts("Yalnızlık 2", "Artist", track("Yalnızlık", ["Artist"]))).toBe(false);
      expect(accepts("Yalnızlık 1", "Artist", track("Yalnızlık 2 - Live", ["Artist"]))).toBe(false);
      expect(accepts("Yalnızlık1", "Artist", track("Yalnızlık 2", ["Artist"]))).toBe(false);
      expect(accepts("Uzun Şarkı 1...", "Artist", track("Uzun Şarkı 12", ["Artist"]))).toBe(false);
      expect(accepts("Senfoni No II...", "Artist", track("Senfoni No III", ["Artist"]))).toBe(false);
      expect(accepts("Senfoni No I...", "Artist", track("Senfoni No II", ["Artist"]))).toBe(false);
      expect(accepts("Senfoni No XI…", "Artist", track("Senfoni No XIV", ["Artist"]))).toBe(false);
    });

    it("accepts the same numbers, spaced or not, and numbers only in a stripped suffix", () => {
      expect(accepts("Yalnızlık 2", "Artist", track("Yalnızlık 2", ["Artist"]))).toBe(true);
      expect(accepts("Yalnızlık2", "Artist", track("Yalnızlık 2", ["Artist"]))).toBe(true);
      expect(accepts("Yalnizlik 2", "Artist", track("Yalnızlık 2 - Live", ["Artist"]))).toBe(true);
      expect(accepts("Song", "Artist", track("Song - Remastered 2011", ["Artist"]))).toBe(true);
      expect(accepts("Uzun Şarkı 1...", "Artist", track("Uzun Şarkı 1 Devam", ["Artist"]))).toBe(true);
      expect(accepts("Senfoni No II...", "Artist", track("Senfoni No II Devam", ["Artist"]))).toBe(true);
      // Roma rakamı olmayan bir sözcükte kesilen önek kabul edilir.
      expect(accepts("ANNE OĞLUN RAP…", "Şam", track("ANNE OĞLUN RAPSTAR", ["Şam"]))).toBe(true);
      // Sözcüğe gömülü rakam sayı belirteci değildir (üretim satırı `SIKINTILI1ŞEY`).
      expect(accepts("SIKINTILIŞEY", "Şam", track("SIKINTILI1ŞEY", ["Şam"]))).toBe(true);
    });

    it("accepts the same number written with thousands separators or leading zeros", () => {
      expect(accepts("10000 Hours", "Dan + Shay", track("10,000 Hours (with Justin Bieber)", ["Dan + Shay", "Justin Bieber"]))).toBe(true);
      expect(accepts("100.000", "Artist", track("100000", ["Artist"]))).toBe(true);
      expect(accepts("Gece 3", "Artist", track("Gece 03", ["Artist"]))).toBe(true);
      expect(accepts("Yalnızlık 1", "Artist", track("Yalnızlık 01", ["Artist"]))).toBe(true);
      expect(accepts("Gece 3", "Artist", track("Gece 13", ["Artist"]))).toBe(false);
      expect(accepts("Sürüm 1.05", "Artist", track("Sürüm 1.5", ["Artist"]))).toBe(false);
      expect(accepts("Sürüm 1.5", "Artist", track("Sürüm 1.05", ["Artist"]))).toBe(false);
    });

    it("treats standalone multi-letter roman numerals as numbers", () => {
      expect(accepts("Hikaye II", "Artist", track("Hikaye III", ["Artist"]))).toBe(false);
      expect(accepts("Hikaye", "Artist", track("Hikaye II", ["Artist"]))).toBe(false);
      expect(accepts("Hikaye IV", "Artist", track("Hikaye VI", ["Artist"]))).toBe(false);
      expect(accepts("Hikaye II", "Artist", track("Hikaye II", ["Artist"]))).toBe(true);
      expect(accepts("hikaye ii", "Artist", track("Hikaye II", ["Artist"]))).toBe(true);
    });

    it("does not let a roman numeral glued to the previous word veto an otherwise identical title", () => {
      expect(accepts("Uzun HikayeII", "Artist", track("Uzun Hikaye II", ["Artist"]))).toBe(true);
      expect(accepts("Uzun Hikaye II", "Artist", track("Uzun HikayeII", ["Artist"]))).toBe(true);
      expect(accepts("Uzun HikayeII", "Artist", track("Uzun Hikaye II - Live", ["Artist"]))).toBe(true);
      expect(accepts("Uzun HikayeII", "Artist", track("Uzun Hikaye III", ["Artist"]))).toBe(false);
      expect(accepts("Uzun Hikaye II", "Artist", track("Uzun HikayeIII", ["Artist"]))).toBe(false);
    });
  });

  describe("sameTitleNumbers", () => {
    const same = (a: string, b: string) => sameTitleNumbers(normalizeName(a), normalizeName(b));

    it("separates titles that differ only in a number or roman numeral", () => {
      expect(trigramSimilarity(normalizeName("Yalnızlık Senfonisi Bölüm 1"), normalizeName("Yalnızlık Senfonisi Bölüm 2")))
        .toBeGreaterThanOrEqual(0.85);
      expect(same("Yalnızlık Senfonisi Bölüm 1", "Yalnızlık Senfonisi Bölüm 2")).toBe(false);
      expect(same("Hikaye II", "Hikaye III")).toBe(false);
      expect(same("Hikaye IX", "Hikaye XI")).toBe(false);
      expect(same("Hikaye XX", "Hikaye XXX")).toBe(false);
    });

    it("keeps each number in its place instead of pooling romans and digits", () => {
      expect(same("Bölüm II 3", "Bölüm III 2")).toBe(false);
      expect(same("Bölüm 2 3", "Bölüm 3 2")).toBe(false);
      expect(same("Bölüm II 3", "Bölüm 2 3")).toBe(true);
      expect(same("Bölüm II 3", "Bölüm II 3")).toBe(true);
      expect(accepts("Bölüm II 3", "Artist", track("Bölüm III 2", ["Artist"]))).toBe(false);
    });

    it("ignores spacing, case and diacritics", () => {
      expect(same("Yalnızlık Senfonisi Bölüm 1", "YALNIZLIK SENFONISI BOLUM1")).toBe(true);
      expect(same("Hikaye II", "hikaye ii")).toBe(true);
      expect(same("Hikaye II", "Hikaye 2")).toBe(true);
      expect(same("Hikaye XIV", "Hikaye 14")).toBe(true);
    });

    it("drops thousands separators and leading zeros before comparing", () => {
      expect(same("10000 Hours", "10,000 Hours")).toBe(true);
      expect(same("10 000 Hours", "10.000 Hours")).toBe(true);
      expect(same("100.000", "100000")).toBe(true);
      expect(same("1,000,000 Dolar", "1000000 Dolar")).toBe(true);
      expect(same("Gece 3", "Gece 03")).toBe(true);
      expect(same("Gece 0", "Gece 00")).toBe(true);
      expect(same("Yalnızlık 1", "Yalnızlık 2")).toBe(false);
      expect(same("10,000 Hours", "1000 Hours")).toBe(false);
      expect(same("Gece 3", "Gece 30")).toBe(false);
      // Ondalık ayraç binlik değildir: `1.5` iki sayıdır.
      expect(same("Sürüm 1.5", "Sürüm 15")).toBe(false);
      // Ondalık kısmın baştaki sıfırı değeri değiştirir.
      expect(same("Sürüm 1.05", "Sürüm 1.5")).toBe(false);
      expect(same("Sürüm 1,05", "Sürüm 1,5")).toBe(false);
      expect(same("Sürüm 1.05", "Sürüm 1.05")).toBe(true);
      expect(same("Sürüm 01.05", "Sürüm 1.05")).toBe(true);
      expect(same("1.000.000", "1000000")).toBe(true);
    });

    it("compares spaceless titles by their digits, letting only a glued roman numeral slide", () => {
      const spaceless = (a: string, b: string) => sameSpacelessTitle(normalizeName(a), normalizeName(b));
      expect(spaceless("Uzun HikayeII", "Uzun Hikaye II")).toBe(true);
      expect(spaceless("Uzun Hikaye II", "Uzun HikayeII")).toBe(true);
      expect(spaceless("Bolum1", "Bölüm 1")).toBe(true);
      expect(spaceless("Gece 03", "Gece 3")).toBe(true);
      expect(spaceless("Hikaye II", "Hikaye III")).toBe(false);
      expect(spaceless("Gece 1.05", "Gece 10.5")).toBe(false);
      // Sözcüğe gömülü rakam yine sayılır: yalnızca Roma rakamı yapışıklıkla kaybolabilir.
      expect(spaceless("SIKINTILI1ŞEY", "SIKINTILI 1 ŞEY")).toBe(false);
      // İki tarafta da Roma rakamı varsa aynı olmalı (`xvi i` → 16, `x v ii` → 2).
      expect(spaceless("Seri XVI I", "Seri X V II")).toBe(false);
    });

    it("does not read ordinary words as roman numerals", () => {
      // Tek harfli I/V/X ve L/C/D/M içeren sözcükler (`mi`, `di`, `mix`) sayı değildir.
      for (const title of ["Sen Mi", "I Love You", "Vay Vay", "Mix", "Bu Gece Di", "Civil War", "Live"]) {
        expect(same(title, `${title} `)).toBe(true);
        expect(same(title, "")).toBe(true);
      }
      expect(same("Kavi", "Kavii")).toBe(true);
    });
  });

  it("accepts a title shortened with an ellipsis when the prefix is long enough", () => {
    const anne = track("ANNE OĞLUN RAPSTAR", ["Şam", "EDIS"]);
    expect(accepts("ANNE OĞLUN…", "Şam", anne)).toBe(true);
    expect(accepts("ANNE OĞLUN ....  ", "Şam", anne)).toBe(true);
    // Kısaltma işareti yoksa önek kuralı uygulanmaz.
    expect(accepts("ANNE OĞLUN", "Şam", anne)).toBe(false);
  });

  it("rejects a different artist, a different title or a too-short prefix", () => {
    expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse", ["Tarkan"]))).toBe(false);
    expect(accepts("Gülümse", "Sezen Aksu", track("Kuzu Kuzu", ["Sezen Aksu"]))).toBe(false);
    expect(accepts("muamma", "Lil Zey", track("Muamma", ["Sagopa Kajmer"]))).toBe(false);
    expect(accepts("Aşk", "Artist", track("Aşk Laftan Anlamaz - Live", ["Artist"]))).toBe(false);
    expect(accepts("Aşk...", "Artist", track("Aşk Laftan Anlamaz", ["Artist"]))).toBe(false);
    expect(accepts("ANNE...", "Şam", track("ANNE OĞLUN RAPSTAR", ["Şam"]))).toBe(false);
    expect(accepts("Fam", "Motive", track("Fame", ["Motive"]))).toBe(false);
  });

  it("rejects a result without artists", () => {
    expect(accepts("Gülümse", "Sezen Aksu", track("Gülümse", []))).toBe(false);
    expect(accepts("Gülümse", "Sezen Aksu", { ...track("Gülümse", ["Sezen Aksu"]), primaryArtist: null })).toBe(false);
  });
});

it("cuts Spotify titles at the first spaced dash and strips trailing brackets", () => {
  expect(baseTrackTitle("muamma - ulubatlı")).toBe("muamma");
  expect(baseTrackTitle("Song – Live — 2011")).toBe("Song");
  expect(baseTrackTitle("Song (Sped Up) [Remix]")).toBe("Song");
  expect(baseTrackTitle("Jay-Z Song")).toBe("Jay-Z Song");
});

it("splits credit lines at commas, ampersands, semicolons, × and a standalone x", () => {
  expect(artistPartsNorm("Drake, Young Thug, 21 Savage")).toEqual(["drake", "young thug", "21 savage"]);
  expect(artistPartsNorm("Drake & 21 Savage")).toEqual(["drake", "21 savage"]);
  expect(artistPartsNorm("Drake; 21 Savage")).toEqual(["drake", "21 savage"]);
  expect(artistPartsNorm("Drake × 21 Savage")).toEqual(["drake", "21 savage"]);
  expect(artistPartsNorm("Drake X 21 Savage")).toEqual(["drake", "21 savage"]);
  expect(artistPartsNorm("Lil Nas X")).toEqual(["lil nas x"]);
  expect(artistPartsNorm("Xxtentacion")).toEqual(["xxtentacion"]);
  expect(artistPartsNorm("Drake, , ")).toEqual(["drake"]);
});

it("detects and strips a trailing ellipsis", () => {
  expect(hasTrailingEllipsis("ANNE OĞLUN...")).toBe(true);
  expect(hasTrailingEllipsis("ANNE OĞLUN …  ")).toBe(true);
  expect(hasTrailingEllipsis("ANNE OĞLUN..")).toBe(false);
  expect(hasTrailingEllipsis("A...B")).toBe(false);
  expect(stripTrailingEllipsis("ANNE OĞLUN.....")).toBe("ANNE OĞLUN");
  expect(stripTrailingEllipsis("ANNE OĞLUN …")).toBe("ANNE OĞLUN");
  expect(stripTrailingEllipsis("Gülümse")).toBe("Gülümse");
});

describe("findCatalogTrack", () => {
  const found = (...items: CatalogTrack[]): CatalogLookup<CatalogTrack[]> => ({ status: "found", item: items });
  const notFound: CatalogLookup<CatalogTrack[]> = { status: "not_found" };
  const unavailable: CatalogLookup<CatalogTrack[]> = { status: "unavailable" };

  /** Arama türüne göre sabit yanıt veren sahte arama. */
  function fake(fielded: CatalogLookup<CatalogTrack[]>, text: CatalogLookup<CatalogTrack[]>) {
    return vi.fn<TrackSearcher>(async (search) => (search.kind === "fielded" ? fielded : text));
  }

  const muamma = query("muamma", "LilZey");
  const right = track("muamma - ulubatlı", ["Lil Zey"], "sp-muamma");
  const wrong = track("Muamma", ["Sagopa Kajmer"], "sp-wrong");

  it("falls back to the text search when the fielded search finds nothing", async () => {
    const search = fake(notFound, found(right));
    expect(await findCatalogTrack(search, muamma)).toEqual({ lookup: { status: "found", item: right }, rejected: false });
    expect(search.mock.calls).toEqual([
      [{ kind: "fielded", title: "muamma", artist: "LilZey" }],
      [{ kind: "text", title: "muamma", artist: "LilZey" }],
    ]);
  });

  it("falls back to the text search when no fielded candidate is accepted", async () => {
    const search = fake(found(wrong, wrong), found(wrong, right));
    expect(await findCatalogTrack(search, muamma)).toEqual({ lookup: { status: "found", item: right }, rejected: false });
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("picks the best ranked accepted candidate, not the first, without a text search", async () => {
    const exact = track("muamma", ["Lil Zey"], "sp-exact");
    const search = fake(found(wrong, track("Kuzu Kuzu", ["Lil Zey"]), right, exact), unavailable);
    expect(await findCatalogTrack(search, muamma)).toEqual({ lookup: { status: "found", item: exact }, rejected: false });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("keeps Spotify's order between equally ranked candidates", async () => {
    const first = track("muamma", ["Lil Zey"], "sp-first");
    const second = track("muamma", ["Lil Zey"], "sp-second");
    expect((await findCatalogTrack(fake(found(first, second), unavailable), muamma)).lookup)
      .toEqual({ status: "found", item: first });
  });

  it("falls back to the text search when the fielded list only has an untyped variant", async () => {
    const remix = track("Fam - Remix", ["Motive"], "remix");
    const fam = track("Fam", ["Motive"], "fam");
    const search = fake(found(remix), found(remix, fam));
    expect(await findCatalogTrack(search, query("Fam", "Motive"))).toEqual({ lookup: { status: "found", item: fam }, rejected: false });
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("reports not_found when both lists only have untyped variants", async () => {
    const remix = track("Fam - Remix", ["Motive"], "remix");
    const sped = track("Fam (Sped Up)", ["Motive"], "sped");
    expect(await findCatalogTrack(fake(found(remix), found(sped, remix)), query("Fam", "Motive")))
      .toEqual({ lookup: { status: "not_found" }, rejected: true });
  });

  it("picks the variant the user typed", async () => {
    const remix = track("Fam - Remix", ["Motive"], "remix");
    const fam = track("Fam", ["Motive"], "fam");
    expect((await findCatalogTrack(fake(found(fam, remix), unavailable), query("Fam - Remix", "Motive"))).lookup)
      .toEqual({ status: "found", item: remix });
  });

  /** Kullanıcı girdisi, Spotify'ın sırasıyla adaylar ve seçilmesi gereken adayın kimliği. */
  const reviewerCases: [title: string, artist: string, candidates: CatalogTrack[], expected: string][] = [
    ["Fam", "Motive", [track("Fam - Remix", ["Motive"], "remix"), track("Fam", ["Motive"], "fam")], "fam"],
    ["Antidepresan", "Mabel Matiz", [
      track("Antidepresan - Speed Up", ["Mabel Matiz"], "speed"), track("Antidepresan", ["Mabel Matiz"], "antidepresan"),
    ], "antidepresan"],
    ["Yalnız...", "Sezen Aksu", [
      track("Yalnızlık Senfonisi", ["Sezen Aksu"], "senfoni"), track("Yalnız", ["Sezen Aksu"], "yalniz"),
    ], "yalniz"],
    ["Intro", "Ceza", [track("Intro", ["Sagopa Kajmer", "Ceza"], "featured"), track("Intro", ["Ceza"], "ceza")], "ceza"],
  ];

  it.each(reviewerCases)("picks the right candidate for %s / %s", async (title, artist, candidates, expected) => {
    const { lookup } = await findCatalogTrack(fake(found(...candidates), unavailable), query(title, artist));
    expect(lookup.status === "found" ? lookup.item.spotifyId : lookup.status).toBe(expected);
  });

  it("ranks title tiers: exact full, exact core, close full, close core, ellipsis prefix", async () => {
    const shortened = query("Rodman Dennis...", "Motive");
    const byTier = [
      track("Rodman Dennis", ["Motive"], "tier0"),
      track("Rodman Dennis - 2023 Version", ["Motive"], "tier1"),
      track("Rodman Denis", ["Motive"], "tier2"),
      track("Rodman Denis - Live Version", ["Motive"], "tier3"),
      track("Rodman Dennis Kurtuluş Yolu Remastered", ["Motive"], "tier4"),
    ];
    expect(byTier.map((item) => trackMatchRank(shortened, item)?.titleTier)).toEqual([0, 1, 2, 3, 4]);
    // Kötüden iyiye sıralı listede en iyisi seçilir; en iyisi çıkarıldıkça bir sonraki kademe kazanır.
    for (let best = 0; best < byTier.length; best += 1) {
      const candidates = byTier.slice(best).reverse();
      const { lookup } = await findCatalogTrack(fake(found(...candidates), unavailable), shortened);
      expect(lookup).toEqual({ status: "found", item: byTier[best] });
    }
  });

  it("ranks the title before the artist: an exact title with a featured artist beats a primary-artist live version", async () => {
    const live = track("Intro - Live", ["Ceza"], "live");
    const featured = track("Intro", ["Sagopa Kajmer", "Ceza"], "featured");
    const intro = query("Intro", "Ceza");
    expect(trackMatchRank(intro, live)).toEqual({ titleTier: 1, artistTier: 0 });
    expect(trackMatchRank(intro, featured)).toEqual({ titleTier: 0, artistTier: 1 });
    expect((await findCatalogTrack(fake(found(live, featured), unavailable), intro)).lookup)
      .toEqual({ status: "found", item: featured });
  });

  it("accepts a featured-only artist match in the fielded list without a text search", async () => {
    const mertel = track("Mertel Kasetçilik", ["Farazi", "Kayra"], "mertel");
    expect(trackMatchRank(query("Mertel Kasetçilik", "Kayra"), mertel)).toEqual({ titleTier: 0, artistTier: 1 });
    const search = fake(found(mertel), found(track("Mertel Kasetçilik", ["Kayra"], "text")));
    expect((await findCatalogTrack(search, query("Mertel Kasetçilik", "Kayra"))).lookup).toEqual({ status: "found", item: mertel });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("ranks a whole credit line match like a primary artist match", () => {
    const itsUp = track("It's Up (feat. Young Thug & 21 Savage)", ["Drake", "Young Thug", "21 Savage"]);
    expect(trackMatchRank(query("It's Up", "Drake / Young Thug / 21 Savage"), itsUp)?.artistTier).toBe(0);
    expect(trackMatchRank(query("It's Up", "Young Thug"), itsUp)?.artistTier).toBe(1);
  });

  it("stops without a text search when the fielded search is unavailable", async () => {
    const search = fake(unavailable, found(right));
    expect(await findCatalogTrack(search, muamma)).toEqual({ lookup: { status: "unavailable" }, rejected: false });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("reports unavailable when the text search is unavailable", async () => {
    expect(await findCatalogTrack(fake(notFound, unavailable), muamma))
      .toEqual({ lookup: { status: "unavailable" }, rejected: false });
    expect(await findCatalogTrack(fake(found(wrong), unavailable), muamma))
      .toEqual({ lookup: { status: "unavailable" }, rejected: true });
  });

  it("reports not_found and whether any candidate was rejected", async () => {
    expect(await findCatalogTrack(fake(notFound, notFound), muamma)).toEqual({ lookup: { status: "not_found" }, rejected: false });
    expect(await findCatalogTrack(fake(notFound, found(wrong)), muamma)).toEqual({ lookup: { status: "not_found" }, rejected: true });
  });

  it("strips a trailing ellipsis from the searched title", async () => {
    const search = fake(notFound, notFound);
    await findCatalogTrack(search, query("ANNE OĞLUN...", "Şam Edis"));
    expect(search.mock.calls.map(([call]) => call.title)).toEqual(["ANNE OĞLUN", "ANNE OĞLUN"]);
  });

  it("sends the fielded and free-text query strings with limit 5 and market TR", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (String(input).startsWith("https://accounts.spotify.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
      return Response.json({ tracks: { items: [] } });
    });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl });
    expect(await findCatalogTrack((search) => catalog.searchTracks(search), query("ANNE OĞLUN…", "Şam Edis")))
      .toEqual({ lookup: { status: "not_found" }, rejected: false });
    const params = fetchImpl.mock.calls.slice(1).map(([input]) => new URL(String(input)).searchParams);
    expect(params.map((p) => p.get("q"))).toEqual(['track:"ANNE OĞLUN" artist:"Şam Edis"', "ANNE OĞLUN Şam Edis"]);
    expect(params.map((p) => [p.get("type"), p.get("limit"), p.get("market")])).toEqual([
      ["track", "5", "TR"], ["track", "5", "TR"],
    ]);
  });
});

describe("searchTracks", () => {
  function catalogReturning(body: unknown, status = 200) {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (String(input).startsWith("https://accounts.spotify.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
      return Response.json(body, { status });
    });
    return createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl });
  }
  const search: TrackSearch = { kind: "text", title: "muamma", artist: "LilZey" };

  it("maps every returned item in Spotify's order and skips null items", async () => {
    const items = [
      { id: "a", name: "Muamma", artists: [{ name: "Sagopa Kajmer" }] },
      null,
      { id: "b", name: "muamma - ulubatlı", artists: [{ name: "Lil Zey" }], album: { images: [] } },
    ];
    expect(await catalogReturning({ tracks: { items } }).searchTracks(search)).toEqual({
      status: "found",
      item: [
        { spotifyId: "a", title: "Muamma", primaryArtist: "Sagopa Kajmer", artists: ["Sagopa Kajmer"], imageUrl: null },
        { spotifyId: "b", title: "muamma - ulubatlı", primaryArtist: "Lil Zey", artists: ["Lil Zey"], imageUrl: null },
      ],
    });
  });

  it("reports not_found for an empty list and unavailable for HTTP or parse errors", async () => {
    expect(await catalogReturning({ tracks: { items: [null] } }).searchTracks(search)).toEqual({ status: "not_found" });
    expect(await catalogReturning({ tracks: {} }).searchTracks(search)).toEqual({ status: "unavailable" });
    expect(await catalogReturning({ error: "boom" }, 500).searchTracks(search)).toEqual({ status: "unavailable" });
  });

  it("mock catalog answers the fielded search only", async () => {
    expect(await mockCatalog.searchTracks({ kind: "fielded", title: " Gülümse ", artist: "Sezen Aksu" })).toMatchObject({
      status: "found", item: [{ title: "Gülümse", primaryArtist: "Sezen Aksu", artists: ["Sezen Aksu"] }],
    });
    expect(await mockCatalog.searchTracks({ kind: "text", title: "Gülümse", artist: "Sezen Aksu" })).toEqual({ status: "not_found" });
  });
});
