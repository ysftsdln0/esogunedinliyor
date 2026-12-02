"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeName } from "@/lib/normalize";
import {
  COVER_PREVIEW_PATH,
  MAX_LIST_ITEMS,
  MAX_NAME_LENGTH,
  type CoverPreviewInput,
  type CoverPreviewResult,
} from "@/lib/upload-contract";

/** Yazmayı bıraktıktan sonra önizleme isteği için beklenen süre. */
export const COVER_PREVIEW_DEBOUNCE_MS = 500;

/** Yalnızca kendi `/kapak/<id>` yolumuz kabul edilir; başka bir değer kapak sayılmaz. */
const COVER_PATH = /^\/kapak\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cleanName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Sunucunun kabul edeceği ad mı; değilse istek gönderilmez. */
function nameKey(value: string): string | null {
  const cleaned = cleanName(value);
  if (!cleaned || cleaned.length > MAX_NAME_LENGTH) return null;
  return normalizeName(cleaned) || null;
}

/** Sanatçı kapağı önbellek anahtarı (normalize ad); geçersiz adda `null`. */
export function artistCoverKey(name: string): string | null {
  const key = nameKey(name);
  return key ? `a:${key}` : null;
}

/** Şarkı kapağı önbellek anahtarı (normalize ad + sanatçı); biri eksikse `null`. */
export function trackCoverKey(title: string, artist: string): string | null {
  const titleKey = nameKey(title);
  const artistKey = nameKey(artist);
  return titleKey && artistKey ? `t:${titleKey}\u0000${artistKey}` : null;
}

function acceptPath(value: unknown): string | null {
  return typeof value === "string" && COVER_PATH.test(value) ? value : null;
}

interface PendingBatch {
  artists: [key: string, name: string][];
  tracks: [key: string, title: string, artist: string][];
}

/**
 * Kontrol ekranındaki sanatçı/şarkı satırları için gerçek kapak yolları.
 *
 * Adlar değişince `COVER_PREVIEW_DEBOUNCE_MS` bekler, yalnızca daha önce sorulmamış
 * anahtarları tek istekte `COVER_PREVIEW_PATH`'e gönderir. Sonuçlar normalize
 * anahtarla saklanır: sıra değişince veya aynı ad geri yazılınca yeniden istek
 * gitmez. Yanıtlar anahtarla eşlendiği için geç gelen bir yanıt başka bir satırın
 * kapağını değiştiremez. Tarayıcı yalnızca aynı origin'e bağlanır; dönen değer
 * `/kapak/<id>` değilse yok sayılır. Hata, hız sınırı veya bulunamayan kayıtta
 * kapak `undefined` kalır ve satır desenli kapağı gösterir.
 */
export function useCoverPreview(
  artistNames: readonly string[],
  tracks: readonly { title: string; artist: string }[],
) {
  const [covers, setCovers] = useState<Readonly<Record<string, string | null>>>({});
  /** Yanıtı beklenen veya alınmış anahtarlar (tekrar istek gitmesin). */
  const requested = useRef(new Set<string>());
  const controllers = useRef(new Set<AbortController>());

  // Henüz sonucu olmayan adlar; değişmedikçe aynı metin → efekt yeniden kurulmaz.
  const pendingSignature = useMemo(() => {
    const batch: PendingBatch = { artists: [], tracks: [] };
    const seen = new Set<string>();
    for (const name of artistNames) {
      const key = artistCoverKey(name);
      if (!key || key in covers || seen.has(key)) continue;
      seen.add(key);
      batch.artists.push([key, cleanName(name)]);
    }
    for (const { title, artist } of tracks) {
      const key = trackCoverKey(title, artist);
      if (!key || key in covers || seen.has(key)) continue;
      seen.add(key);
      batch.tracks.push([key, cleanName(title), cleanName(artist)]);
    }
    return batch.artists.length + batch.tracks.length > 0 ? JSON.stringify(batch) : "";
  }, [artistNames, tracks, covers]);

  useEffect(() => {
    if (!pendingSignature) return;
    const timer = setTimeout(() => {
      const parsed = JSON.parse(pendingSignature) as PendingBatch;
      const batch: PendingBatch = {
        artists: parsed.artists.filter(([key]) => !requested.current.has(key)).slice(0, MAX_LIST_ITEMS),
        tracks: parsed.tracks.filter(([key]) => !requested.current.has(key)).slice(0, MAX_LIST_ITEMS),
      };
      const keys = [...batch.artists.map(([key]) => key), ...batch.tracks.map(([key]) => key)];
      if (keys.length === 0) return;
      for (const key of keys) requested.current.add(key);

      const body: CoverPreviewInput = {
        artists: batch.artists.map(([, name]) => name),
        tracks: batch.tracks.map(([, title, artist]) => ({ title, artist })),
      };
      const controller = new AbortController();
      controllers.current.add(controller);

      void (async () => {
        let result: Partial<CoverPreviewResult> | null;
        try {
          const response = await fetch(COVER_PREVIEW_PATH, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          });
          result = response.ok ? (await response.json()) as Partial<CoverPreviewResult> : {};
        } catch {
          // Ağ hatası veya iptal: anahtarlar serbest kalır, sonraki düzenlemede yeniden sorulur.
          result = null;
        } finally {
          controllers.current.delete(controller);
        }
        if (controller.signal.aborted) return;
        if (result === null) {
          for (const key of keys) requested.current.delete(key);
          return;
        }
        const artistPaths = Array.isArray(result.artists) ? result.artists : [];
        const trackPaths = Array.isArray(result.tracks) ? result.tracks : [];
        const update: Record<string, string | null> = {};
        batch.artists.forEach(([key], index) => { update[key] = acceptPath(artistPaths[index]); });
        batch.tracks.forEach(([key], index) => { update[key] = acceptPath(trackPaths[index]); });
        setCovers((previous) => ({ ...previous, ...update }));
      })();
    }, COVER_PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [pendingSignature]);

  // Ekran kapanınca yarım kalan istekler iptal edilir.
  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const controller of active) controller.abort();
      active.clear();
    };
  }, []);

  const artistCover = useCallback((name: string): string | undefined => {
    const key = artistCoverKey(name);
    return (key && covers[key]) || undefined;
  }, [covers]);

  const trackCover = useCallback((title: string, artist: string): string | undefined => {
    const key = trackCoverKey(title, artist);
    return (key && covers[key]) || undefined;
  }, [covers]);

  return { artistCover, trackCover };
}
