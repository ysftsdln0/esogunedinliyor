import type {
  CampusStats,
  DepartmentStats,
  FacultyStats,
  GenreShare,
  NicheArtist,
  PersonalStats,
  RankedArtist,
  RankedTrack,
} from "@/lib/types";

/*
 * Önizleme veri seti.
 *
 * Sanatçı ve şarkı adları bilinçli olarak jeneriktir ("Sanatçı A", "Şarkı B").
 * Gerçek bir sanatçıya ait istatistik uydurulmaz. Fakülte adları ESOGÜ'nün
 * gerçek fakülteleridir; sayılar örnektir.
 */

const faculties: FacultyStats[] = [
  {
    id: "muhendislik-mimarlik",
    name: "Mühendislik-Mimarlık Fakültesi",
    shortName: "Mühendislik",
    participants: 312,
    avgMinutes: 34_880,
    topArtist: "Sanatçı C",
  },
  {
    id: "tip",
    name: "Tıp Fakültesi",
    shortName: "Tıp",
    participants: 168,
    avgMinutes: 27_410,
    topArtist: "Sanatçı B",
  },
  {
    id: "iibf",
    name: "İktisadi ve İdari Bilimler Fakültesi",
    shortName: "İİBF",
    participants: 214,
    avgMinutes: 31_960,
    topArtist: "Sanatçı A",
  },
  {
    id: "fen-edebiyat",
    name: "Fen-Edebiyat Fakültesi",
    shortName: "Fen-Edebiyat",
    participants: 197,
    avgMinutes: 38_120,
    topArtist: "Sanatçı F",
  },
  {
    id: "egitim",
    name: "Eğitim Fakültesi",
    shortName: "Eğitim",
    participants: 143,
    avgMinutes: 29_340,
    topArtist: "Sanatçı A",
  },
  {
    id: "ziraat",
    name: "Ziraat Fakültesi",
    shortName: "Ziraat",
    participants: 88,
    avgMinutes: 30_270,
    topArtist: "Sanatçı H",
  },
  {
    id: "saglik-bilimleri",
    name: "Sağlık Bilimleri Fakültesi",
    shortName: "Sağlık Bilimleri",
    participants: 118,
    avgMinutes: 26_950,
    topArtist: "Sanatçı D",
  },
];

/** Gerçek ESOGÜ bölümlerinden örnekler; ortalama dakikaya göre azalan. Sayılar örnektir. */
const departments: DepartmentStats[] = [
  {
    id: "bilgisayar-muhendisligi",
    name: "Bilgisayar Mühendisliği",
    shortName: "Bilgisayar Müh.",
    facultyShortName: "Mühendislik",
    participants: 64,
    avgMinutes: 37_940,
    topArtist: "Sanatçı C",
  },
  {
    id: "mimarlik",
    name: "Mimarlık",
    shortName: "Mimarlık",
    facultyShortName: "Mühendislik",
    participants: 41,
    avgMinutes: 36_210,
    topArtist: "Sanatçı F",
  },
  {
    id: "isletme",
    name: "İşletme",
    shortName: "İşletme",
    facultyShortName: "İİBF",
    participants: 58,
    avgMinutes: 33_480,
    topArtist: "Sanatçı A",
  },
  {
    id: "makine-muhendisligi",
    name: "Makine Mühendisliği",
    shortName: "Makine Müh.",
    facultyShortName: "Mühendislik",
    participants: 52,
    avgMinutes: 31_150,
    topArtist: "Sanatçı H",
  },
  {
    id: "ozel-egitim",
    name: "Özel Eğitim",
    shortName: "Özel Eğitim",
    facultyShortName: "Eğitim",
    participants: 33,
    avgMinutes: 29_910,
    topArtist: "Sanatçı A",
  },
  {
    id: "hemsirelik",
    name: "Hemşirelik",
    shortName: "Hemşirelik",
    facultyShortName: "Sağlık Bilimleri",
    participants: 47,
    avgMinutes: 28_630,
    topArtist: "Sanatçı D",
  },
  {
    id: "tip",
    name: "Tıp",
    shortName: "Tıp",
    facultyShortName: "Tıp",
    participants: 96,
    avgMinutes: 27_880,
    topArtist: "Sanatçı B",
  },
];

const participants = faculties.reduce((sum, f) => sum + f.participants, 0);
const totalMinutes = faculties.reduce(
  (sum, f) => sum + f.participants * f.avgMinutes,
  0,
);

const share = (listeners: number) =>
  Math.round((listeners / participants) * 1000) / 1000;

const artistRows: ReadonlyArray<[name: string, listeners: number, first: number]> = [
  ["Sanatçı A", 421, 148],
  ["Sanatçı B", 356, 97],
  ["Sanatçı C", 318, 104],
  ["Sanatçı D", 274, 61],
  ["Sanatçı E", 239, 52],
  ["Sanatçı F", 205, 58],
  ["Sanatçı G", 181, 33],
  ["Sanatçı H", 160, 41],
  ["Sanatçı İ", 142, 27],
  ["Sanatçı J", 127, 22],
];

const topArtists: RankedArtist[] = artistRows.map(
  ([name, listeners, firstPlaceCount], i) => ({
    rank: i + 1,
    name,
    listeners,
    topListShare: share(listeners),
    firstPlaceCount,
  }),
);

const trackRows: ReadonlyArray<[title: string, artist: string, listeners: number]> = [
  ["Şarkı K", "Sanatçı A", 287],
  ["Şarkı B", "Sanatçı C", 241],
  ["Şarkı Ç", "Sanatçı B", 219],
  ["Şarkı M", "Sanatçı A", 188],
  ["Şarkı D", "Sanatçı E", 166],
  ["Şarkı Ş", "Sanatçı F", 149],
  ["Şarkı G", "Sanatçı D", 133],
  ["Şarkı Ö", "Sanatçı B", 121],
  ["Şarkı T", "Sanatçı G", 104],
  ["Şarkı Ü", "Sanatçı H", 96],
];

const topTracks: RankedTrack[] = trackRows.map(([title, artist, listeners], i) => ({
  rank: i + 1,
  title,
  artist,
  listeners,
  topListShare: share(listeners),
}));

const genres: GenreShare[] = [
  { name: "Türkçe rap", share: 0.27 },
  { name: "Pop", share: 0.21 },
  { name: "Alternatif / indie", share: 0.16 },
  { name: "Rock", share: 0.12 },
  { name: "Arabesk & fantezi", share: 0.09 },
  { name: "Elektronik", share: 0.08 },
  { name: "Diğer", share: 0.07 },
];

const nicheArtists: NicheArtist[] = [
  { name: "Sanatçı Q", listeners: 1 },
  { name: "Sanatçı Ğ", listeners: 2 },
  { name: "Sanatçı X", listeners: 1 },
  { name: "Sanatçı Y", listeners: 1 },
  { name: "Sanatçı Z", listeners: 2 },
  { name: "Sanatçı W", listeners: 1 },
  { name: "Sanatçı Ş", listeners: 2 },
  { name: "Sanatçı V", listeners: 1 },
];

export const demoCampusStats: CampusStats = {
  source: "demo",
  year: 2026,
  generatedAt: "2026-11-27T12:00:00.000Z",
  participants,
  totalMinutes,
  avgMinutes: Math.round(totalMinutes / participants),
  topArtists,
  topTracks,
  genres,
  faculties,
  departments,
  nicheArtists,
};

export const demoPersonalStats: PersonalStats = {
  source: "demo",
  facultyId: "muhendislik-mimarlik",
  minutes: 58_214,
  listenerTopPercent: 12,
  topArtist: { name: "Sanatçı D", campusRank: 4 },
  topArtists: [
    { name: "Sanatçı D" },
    { name: "Sanatçı A" },
    { name: "Sanatçı F" },
    { name: "Sanatçı C" },
    { name: "Sanatçı H" },
  ],
  topTracks: [
    { title: "Şarkı G", artist: "Sanatçı D" },
    { title: "Şarkı K", artist: "Sanatçı A" },
    { title: "Şarkı Ş", artist: "Sanatçı F" },
    { title: "Şarkı B", artist: "Sanatçı C" },
    { title: "Şarkı Ü", artist: "Sanatçı H" },
  ],
  topGenre: "Alternatif / indie",
  tasteDistinctTopPercent: 5,
};

/** Henüz kimsenin katılmadığı durumu önizlemek için boş veri seti. */
export const demoEmptyCampusStats: CampusStats = {
  ...demoCampusStats,
  participants: 0,
  totalMinutes: 0,
  avgMinutes: 0,
  topArtists: [],
  topTracks: [],
  genres: [],
  faculties: [],
  departments: [],
  nicheArtists: [],
};
