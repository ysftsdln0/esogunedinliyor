"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CoverPreviewTracker, pathsFromResponse } from "@/components/upload/cover-preview-tracker";
import { normalizeName } from "@/lib/normalize";
import {
  COVER_PREVIEW_PATH,
  MAX_LIST_ITEMS,
  MAX_NAME_LENGTH,
  type CoverPreviewInput,
} from "@/lib/upload-contract";

/** Yazmayı bıraktıktan sonra önizleme isteği için beklenen süre. */
export const COVER_PREVIEW_DEBOUNCE_MS = 500;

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

interface ArtistEntry { key: string; kind: "artist"; name: string }
interface TrackEntry { key: string; kind: "track"; title: string; artist: string }
type WantedEntry = ArtistEntry | TrackEntry;

/** Ekrandaki sırayla, tekilleştirilmiş, sunucunun kabul edeceği adlar. */
function wantedEntries(
  artistNames: readonly string[],
  tracks: readonly { title: string; artist: string }[],
): WantedEntry[] {
  const entries: WantedEntry[] = [];
  const seen = new Set<string>();
  for (const name of artistNames) {
    const key = artistCoverKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({ key, kind: "artist", name: cleanName(name) });
  }
  for (const { title, artist } of tracks) {
    const key = trackCoverKey(title, artist);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({ key, kind: "track", title: cleanName(title), artist: cleanName(artist) });
  }
  return entries;
}

/**
 * Kontrol ekranındaki sanatçı/şarkı satırları için gerçek kapak yolları.
 *
 * Adlar değişince `COVER_PREVIEW_DEBOUNCE_MS` bekler, yalnızca sorulabilir
 * anahtarları (bkz. `CoverPreviewTracker`) tek istekte `COVER_PREVIEW_PATH`'e
 * gönderir. Yalnızca bulunan yollar saklanır: `null`, OK olmayan yanıt (hız sınırı,
 * sunucu meşgul) veya ağ hatası anahtarı ~3 sn sonra bir kez daha sorulabilir
 * bırakır, ikinci denemeden sonra o ad değişene kadar vazgeçilir. Sonuçlar
 * normalize anahtarla saklanır: sıra değişince veya aynı ad geri yazılınca yeniden
 * istek gitmez. Yanıtlar anahtarla eşlendiği için geç gelen bir yanıt başka bir
 * satırın kapağını değiştiremez. Tarayıcı yalnızca aynı origin'e bağlanır; dönen
 * değer `/kapak/<id>` veya `/kapak/onizleme/<id>` değilse yok sayılır. Kapak yoksa
 * satır desenli kapağı gösterir.
 */
export function useCoverPreview(
  artistNames: readonly string[],
  tracks: readonly { title: string; artist: string }[],
) {
  /** Yalnızca bulunan yollar (render bunu okur). */
  const [covers, setCovers] = useState<Readonly<Record<string, string>>>({});
  /** Yanıt veya yeniden deneme zamanı gelince efekti yeniden değerlendirir. */
  const [tick, setTick] = useState(0);
  const tracker = useRef<CoverPreviewTracker | null>(null);
  const controllers = useRef(new Set<AbortController>());

  // Aynı adlar → aynı metin → efekt yeniden kurulmaz (ör. yalnızca sıra değişince).
  const signature = useMemo(() => JSON.stringify(wantedEntries(artistNames, tracks)), [artistNames, tracks]);

  useEffect(() => {
    tracker.current ??= new CoverPreviewTracker();
    const state = tracker.current;
    const entries = JSON.parse(signature) as WantedEntry[];
    state.forgetExcept(new Set(entries.map(({ key }) => key)));

    const ready = entries.filter(({ key }) => state.isRequestable(key, Date.now()));
    if (ready.length === 0) {
      // Sorulacak ad yok; yeniden denemesi bekleyen varsa zamanı gelince yeniden bak.
      const next = state.nextRetryAt(entries.map(({ key }) => key));
      if (next === null) return;
      const timer = setTimeout(() => setTick((value) => value + 1), Math.max(0, next - Date.now()));
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(() => {
      const now = Date.now();
      const requestable = ready.filter(({ key }) => state.isRequestable(key, now));
      const artists = requestable.filter((entry): entry is ArtistEntry => entry.kind === "artist").slice(0, MAX_LIST_ITEMS);
      const trackEntries = requestable.filter((entry): entry is TrackEntry => entry.kind === "track").slice(0, MAX_LIST_ITEMS);
      const keys = [...artists, ...trackEntries].map(({ key }) => key);
      if (keys.length === 0) return;
      state.begin(keys);

      const body: CoverPreviewInput = {
        artists: artists.map(({ name }) => name),
        tracks: trackEntries.map(({ title, artist }) => ({ title, artist })),
      };
      const controller = new AbortController();
      controllers.current.add(controller);

      void (async () => {
        let result: unknown = null;
        try {
          const response = await fetch(COVER_PREVIEW_PATH, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          });
          // OK olmayan yanıt (hız sınırı, meşgul, hata): tüm anahtarlar başarısız deneme sayılır.
          if (response.ok) result = await response.json();
        } catch {
          // Ağ hatası veya iptal; iptal aşağıda ayrıca ele alınır.
          result = null;
        } finally {
          controllers.current.delete(controller);
        }
        if (controller.signal.aborted) {
          state.cancel(keys);
          return;
        }
        const settledAt = Date.now();
        const artistPaths = pathsFromResponse(result, "artists", artists.length);
        const trackPaths = pathsFromResponse(result, "tracks", trackEntries.length);
        const found: Record<string, string> = {};
        artists.forEach(({ key }, index) => {
          state.settle(key, artistPaths[index], settledAt);
          const path = artistPaths[index];
          if (path) found[key] = path;
        });
        trackEntries.forEach(({ key }, index) => {
          state.settle(key, trackPaths[index], settledAt);
          const path = trackPaths[index];
          if (path) found[key] = path;
        });
        if (Object.keys(found).length > 0) setCovers((previous) => ({ ...previous, ...found }));
        setTick((value) => value + 1);
      })();
    }, COVER_PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [signature, tick]);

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
    return key ? covers[key] : undefined;
  }, [covers]);

  const trackCover = useCallback((title: string, artist: string): string | undefined => {
    const key = trackCoverKey(title, artist);
    return key ? covers[key] : undefined;
  }, [covers]);

  return { artistCover, trackCover };
}
