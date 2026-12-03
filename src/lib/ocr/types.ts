export type FieldConfidence = "high" | "low";

export type RecognizedCardKind =
  | "top_artists"
  | "top_tracks"
  | "minutes"
  | "top_genre"
  | "summary";

export interface OcrArtistItem {
  value: string;
  confidence: FieldConfidence;
}

export interface OcrTrackItem {
  title: string;
  artist: string | null;
  confidence: FieldConfidence;
}

export interface OcrMinutesField {
  value: number;
  confidence: FieldConfidence;
}

export interface OcrGenreField {
  value: string;
  confidence: FieldConfidence;
}

export interface OcrDraft {
  topArtists: { value: string; confidence: FieldConfidence }[]; // ≤5, sıralı
  topTracks: { title: string; artist: string | null; confidence: FieldConfidence }[]; // ≤5
  minutes: { value: number; confidence: FieldConfidence } | null;
  topGenre: { value: string; confidence: FieldConfidence } | null;
  year: number | null;
  recognizedCards: ("top_artists" | "top_tracks" | "minutes" | "top_genre" | "summary")[];
  unreadableImages: number[]; // hiçbir Wrapped kartı tanınmayan görsellerin sırası
}

export interface OcrBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Kelimenin karakter (sembol) kutusunun yatay aralığı */
export interface OcrSymbolSpan {
  text: string;
  x0: number;
  x1: number;
}

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: OcrBbox;
  symbols?: OcrSymbolSpan[];
}

export interface OcrLine {
  text: string;
  confidence: number;
  bbox: OcrBbox;
  /** Sayfa geçişinin kelime kutuları (varsa); sıra öneki ve kapak kırıntısı kesmek için */
  words?: OcrWord[];
}

export interface OcrPage {
  lines: OcrLine[];
  width?: number;
  height?: number;
}

export interface OcrProgress {
  imageIndex: number;
  ratio: number;
}

export interface RunOcrOptions {
  onProgress: (progress: OcrProgress) => void;
  signal: AbortSignal;
}

export type OcrErrorCode =
  | "aborted"
  | "no_files"
  | "worker_init_failed"
  | "ocr_failed"
  | "unsupported_environment";

export class OcrError extends Error {
  readonly code: OcrErrorCode;

  constructor(code: OcrErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OcrError";
    this.code = code;
  }
}
