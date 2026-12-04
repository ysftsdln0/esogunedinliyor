import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OcrStep } from "@/components/upload/OcrStep";
import { ERROR_MESSAGES } from "@/lib/upload-contract";

type OcrStepProps = ComponentProps<typeof OcrStep>;

const noop = () => undefined;

function render(overrides: Partial<OcrStepProps> = {}): string {
  const props: OcrStepProps = {
    headingRef: createRef<HTMLHeadingElement>(),
    imageReadEnabled: true,
    readAvailabilityChecking: false,
    fileInputRef: createRef<HTMLInputElement>(),
    images: [],
    dragActive: false,
    ocrRunning: false,
    ocrProgress: null,
    ocrCancelled: false,
    ocrError: null,
    selectionNotice: null,
    onDragActiveChange: noop,
    onFileInputChange: noop,
    onDropFiles: noop,
    onPickAppend: noop,
    onPickReplace: noop,
    onRemoveImage: noop,
    onClearImages: noop,
    onRunOcr: noop,
    onCancelOcr: noop,
    onRetryReadAvailability: noop,
    onBack: noop,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(OcrStep, props));
}

/** "Elle gir", "Elle gireceğim", "Bilgileri elle gir", "elle girebilirsin" vb. */
const MANUAL_ENTRY = /\belle\b|manuel/i;

describe("OcrStep without manual entry", () => {
  it("shows the reading-unavailable state with retry and home, never a manual path, when reading is not configured", () => {
    const html = render({ imageReadEnabled: false });
    expect(ERROR_MESSAGES.read_unavailable).toBe("Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene.");
    expect(html).toContain(ERROR_MESSAGES.read_unavailable);
    expect(html).toContain('data-testid="read-unavailable-notice"');
    expect(html).toContain("Tekrar dene");
    expect(html).toContain("Ana sayfaya dön");
    expect(html).toContain('href="/"');
    expect(html).not.toMatch(MANUAL_ENTRY);
    // Görsel seçici yok: okuma kapalıyken görsel seçilemez.
    expect(html).not.toContain("wrapped-images-input");
  });

  it("disables retry while availability is being rechecked", () => {
    const html = render({ imageReadEnabled: false, readAvailabilityChecking: true });
    expect(html).toContain("Kontrol ediliyor…");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Kontrol ediliyor…<\/button>/);
  });

  it("offers no manual entry in the initial step 2", () => {
    const html = render();
    expect(html).toContain("wrapped-images-input");
    expect(html).not.toMatch(MANUAL_ENTRY);
  });

  it("names the three supported recaps and guides YouTube Music / Apple Music users", () => {
    const html = render();
    expect(html).toContain("Spotify Wrapped, YouTube Music Recap ya da Apple Music Replay özet");
    expect(html).toMatch(/data-testid="other-services-note"[^>]*>[\s\S]*YouTube Music ya da Apple Music mi kullanıyorsun\?/);
    expect(html).toContain("YouTube Music Recap ya da Apple Music Replay özetini aç");
  });

  it("scopes the four-field summary card to Spotify and states what YouTube Music / Apple Music users must send", () => {
    const html = render();
    expect(html).toContain("Spotify özet kartında dördü de vardır.");
    expect(html).not.toMatch(/(?<!Spotify )Özet kartında dördü de vardır/);
    expect(html).toContain("Özette tür yoksa top tür boş kalır; yine de gönderebilirsin.");
    expect(html).toContain("Sanatçılar ve dinleme dakikası zorunlu: ikisi tek kartta yoksa ilgili kartları birlikte seç.");
  });

  it("offers only retry and a different image after a cancelled read", () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "kart.jpg", { type: "image/jpeg" });
    const html = render({
      ocrCancelled: true,
      images: [{ id: "img-1", file, previewUrl: "blob:kart", status: "pending" }],
    });
    expect(html).toContain("Görsel okuma iptal edildi.");
    expect(html).toContain("Tekrar oku");
    expect(html).toContain("Farklı görsel seç");
    expect(html).not.toMatch(MANUAL_ENTRY);
  });

  it("offers retry, a different image and home on read_unavailable, never manual entry", () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "kart.jpg", { type: "image/jpeg" });
    const html = render({
      images: [{ id: "img-1", file, previewUrl: "blob:kart", status: "pending" }],
      ocrError: { code: "read_unavailable", message: ERROR_MESSAGES.read_unavailable, retryable: true },
    });
    expect(html).toContain(ERROR_MESSAGES.read_unavailable);
    expect(html).toContain("Tekrar dene");
    expect(html).toContain("Farklı görsel seç");
    expect(html).toContain("Ana sayfaya dön");
    expect(html).not.toMatch(MANUAL_ENTRY);
  });

  it("offers no manual entry on a read error", () => {
    const html = render({
      ocrError: { code: "read_failed", message: ERROR_MESSAGES.read_failed, retryable: true },
    });
    expect(html).toContain(ERROR_MESSAGES.read_failed);
    expect(html).toContain("Farklı görsel seç");
    expect(html).not.toContain("Ana sayfaya dön");
    expect(html).not.toMatch(MANUAL_ENTRY);
  });
});
