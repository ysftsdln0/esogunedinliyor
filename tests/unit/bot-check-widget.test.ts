// @vitest-environment happy-dom
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_CHECK_OUTDATED_MESSAGE, BOT_CHECK_SLOW_MESSAGE, BOT_CHECK_SLOW_MS } from "@/components/upload/bot-check-start";
import { STALE_DEPLOY_ACTION, STALE_DEPLOY_MESSAGE, UPLOAD_RELOAD_NOTE } from "@/lib/stale-deploy";
import type { BotChallenge, BotChallengeResult } from "@/lib/upload-contract";

const mocks = vi.hoisted(() => ({
  requestBotChallenge: vi.fn<() => Promise<unknown>>(),
  loadAltcha: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@/server/actions/bot-check", () => ({ requestBotChallenge: mocks.requestBotChallenge }));
vi.mock("@/components/upload/altcha-loader", () => ({ loadAltcha: mocks.loadAltcha }));

const { BotCheckWidget } = await import("@/components/upload/BotCheckWidget");

const challenge = { parameters: {}, signature: "ab" } as unknown as BotChallenge;
const success: BotChallengeResult = { ok: true, data: challenge };
const unrecognized = () => new UnrecognizedActionError('Server Action "abc" was not found on the server.');

function deferred() {
  let resolve: (value: unknown) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Sıradaki meydan okuma isteği elle sonuçlandırılana kadar bekler. */
function pendingChallenge() {
  const request = deferred();
  mocks.requestBotChallenge.mockImplementationOnce(() => request.promise);
  return request;
}

let root: Root;
let host: HTMLDivElement;
/** Bot kutusunun dışındaki alan (ör. şarkı sanatçısı). */
let field: HTMLInputElement;
let mounted = false;

async function render(resetKey = 0, onPayload: (payload: string) => void = () => undefined) {
  await act(async () => {
    root.render(createElement(BotCheckWidget, { resetKey, onPayload }));
  });
  mounted = true;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function settle(action: () => void) {
  await act(async () => {
    action();
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function unmount() {
  await act(async () => root.unmount());
  mounted = false;
}

const box = () => host.querySelector<HTMLElement>('[data-testid="bot-check"]')!;
const slowNote = () => host.querySelector<HTMLElement>('[data-testid="bot-check-slow"]');
const reloadNotice = () => host.querySelector<HTMLElement>('[data-testid="stale-deploy-notice"]');
const widget = () => host.querySelector("altcha-widget");
const liveText = () => host.querySelector('[aria-live="polite"]')!.textContent;
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent === name) ?? null;

/** İlk açılış geçici hatayla biter, öğrenci "Tekrar dene"ye basar; yeni istek bekler. */
async function retryAfterFailure() {
  const first = pendingChallenge();
  await render();
  await settle(() => first.reject(new TypeError("Failed to fetch")));
  const retried = pendingChallenge();
  const retry = button("Tekrar dene")!;
  retry.focus();
  await settle(() => retry.click());
  // Düğme kalktı; odak boşta kalır.
  expect(document.activeElement).toBe(document.body);
  return retried;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  mocks.requestBotChallenge.mockReset();
  mocks.loadAltcha.mockReset().mockResolvedValue(undefined);
  field = document.createElement("input");
  host = document.createElement("div");
  document.body.append(field, host);
  root = createRoot(host);
});

afterEach(async () => {
  if (mounted) await unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BotCheckWidget — slow load", () => {
  it("shows a polite note with a reload button at 10 s and keeps waiting", async () => {
    pendingChallenge();
    await render();
    field.focus();
    await advance(BOT_CHECK_SLOW_MS - 1);
    expect(slowNote()).toBeNull();
    await advance(1);
    expect(BOT_CHECK_SLOW_MS).toBe(10_000);
    expect(slowNote()?.textContent).toContain(BOT_CHECK_SLOW_MESSAGE);
    expect(slowNote()?.textContent).toContain(UPLOAD_RELOAD_NOTE);
    expect(button(STALE_DEPLOY_ACTION)).not.toBeNull();
    expect(liveText()).toBe(BOT_CHECK_SLOW_MESSAGE);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(box().dataset.state).toBe("loading");
    expect(document.activeElement).toBe(field);

    await advance(60 * 60_000);
    expect(box().dataset.state).toBe("loading");
    expect(reloadNotice()).toBeNull();
  });

  it.each([["the body", false], ["a field", true]])(
    "mounts the widget on a success at 20 s without moving focus from %s",
    async (_label, inField) => {
      const request = pendingChallenge();
      await render();
      if (inField) field.focus();
      const before = document.activeElement;
      await advance(20_000);
      await settle(() => request.resolve(success));
      expect(widget()).not.toBeNull();
      expect(slowNote()).toBeNull();
      expect(reloadNotice()).toBeNull();
      expect(document.activeElement).toBe(before);
      await settle(() => widget()!.dispatchEvent(
        new CustomEvent("statechange", { detail: { state: "verified", payload: "p" } }),
      ));
      expect(box().dataset.state).toBe("verified");
    },
  );

  it("shows the stale notice when the action turns out stale at 20 s", async () => {
    const request = pendingChallenge();
    await render();
    await advance(20_000);
    await settle(() => request.reject(unrecognized()));
    expect(reloadNotice()?.textContent).toContain(STALE_DEPLOY_MESSAGE);
    expect(slowNote()).toBeNull();
    expect(box().dataset.state).toBe("error");
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ["a failed module", "outdated"],
    ["a failed request", "error"],
  ])("replaces the note with the real result after %s", async (_label, kind) => {
    const chunk = deferred();
    if (kind === "outdated") mocks.loadAltcha.mockImplementationOnce(() => chunk.promise);
    const request = pendingChallenge();
    await render();
    await advance(20_000);
    await settle(() => {
      if (kind === "outdated") {
        chunk.reject(new Error("Loading chunk failed"));
        request.resolve(success);
      } else {
        request.reject(new TypeError("Failed to fetch"));
      }
    });
    expect(slowNote()).toBeNull();
    if (kind === "outdated") expect(reloadNotice()?.textContent).toContain(BOT_CHECK_OUTDATED_MESSAGE);
    else expect(button("Tekrar dene")).not.toBeNull();
  });

  it("clears the slow timer once the result is in", async () => {
    mocks.requestBotChallenge.mockResolvedValue(success);
    await render();
    await advance(0);
    expect(widget()).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await advance(BOT_CHECK_SLOW_MS);
    expect(slowNote()).toBeNull();
  });

  it("restarts the timer when a newer run replaces the pending one", async () => {
    pendingChallenge();
    await render(0);
    await advance(BOT_CHECK_SLOW_MS - 1_000);
    pendingChallenge();
    await render(1);
    expect(vi.getTimerCount()).toBe(1);
    await advance(BOT_CHECK_SLOW_MS - 1);
    expect(slowNote()).toBeNull();
    await advance(1);
    expect(slowNote()).not.toBeNull();

    pendingChallenge();
    await render(2);
    expect(slowNote()).toBeNull();
  });

  it("drops the previous run's timer when an expired challenge is refreshed", async () => {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    pendingChallenge();
    await settle(() => widget()!.dispatchEvent(new CustomEvent("statechange", { detail: { state: "expired" } })));
    expect(vi.getTimerCount()).toBe(1);
    await advance(BOT_CHECK_SLOW_MS);
    expect(slowNote()).not.toBeNull();
  });

  it("leaves no timer behind after unmount", async () => {
    pendingChallenge();
    await render();
    expect(vi.getTimerCount()).toBe(1);
    await unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows a retryable error when the widget cannot be built from the answer", async () => {
    // `JSON.stringify` BigInt'te fırlatır: kutu "hazırlanıyor"da kalmamalı.
    mocks.requestBotChallenge.mockResolvedValue({ ok: true, data: { parameters: { cost: BigInt(1) } } });
    await render();
    await advance(0);
    expect(box().dataset.state).toBe("error");
    expect(button("Tekrar dene")).not.toBeNull();
  });

  it("shows a visible error when the request or the loader throws synchronously", async () => {
    mocks.requestBotChallenge.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await render();
    await advance(0);
    expect(box().dataset.state).toBe("error");
    expect(button("Tekrar dene")).not.toBeNull();

    mocks.loadAltcha.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render(1);
    await advance(0);
    expect(box().dataset.state).toBe("error");
    expect(reloadNotice()?.textContent).toContain(BOT_CHECK_OUTDATED_MESSAGE);
  });
});

describe("BotCheckWidget — focus after “Tekrar dene”", () => {
  const stale = (request: ReturnType<typeof deferred>) => () => request.reject(unrecognized());
  const plain = (request: ReturnType<typeof deferred>) => () => request.reject(new TypeError("Failed to fetch"));
  const cases = [
    ["reload", stale, STALE_DEPLOY_ACTION],
    ["retry", plain, "Tekrar dene"],
  ] as const;

  it.each(cases)("moves idle focus to the new %s button", async (_label, fail, name) => {
    const request = await retryAfterFailure();
    await advance(20_000);
    await settle(fail(request));
    expect(button(name)).not.toBeNull();
    expect(document.activeElement).toBe(button(name));
  });

  it.each(cases)("leaves focus in a field outside the box when the %s button arrives late", async (_label, fail, name) => {
    const request = await retryAfterFailure();
    field.focus();
    await advance(20_000);
    await settle(fail(request));
    expect(button(name)).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it("also moves focus that sits inside the box", async () => {
    const request = await retryAfterFailure();
    await advance(BOT_CHECK_SLOW_MS);
    expect(button(STALE_DEPLOY_ACTION)).not.toBeNull();
    // Sonuç gelirken kalkmayan bir öğe gerekir (yavaşlık notu sonuçla birlikte kalkar).
    const inside = document.createElement("button");
    box().append(inside);
    inside.focus();
    await settle(plain(request));
    expect(document.activeElement).toBe(button("Tekrar dene"));
  });

  it.each(cases)("moves focus from the slow note's button to the new %s button after a retry", async (_label, fail, name) => {
    const request = await retryAfterFailure();
    await advance(BOT_CHECK_SLOW_MS);
    slowNote()!.querySelector("button")!.focus();
    await settle(fail(request));
    expect(slowNote()).toBeNull();
    expect(document.activeElement).toBe(button(name));
  });

  it("moves idle focus to the box when the retry mounts the widget", async () => {
    const request = await retryAfterFailure();
    await settle(() => request.resolve(success));
    expect(widget()).not.toBeNull();
    expect(button("Tekrar dene")).toBeNull();
    expect(document.activeElement).toBe(box());
  });

  it("leaves focus in a field outside the box when the retry mounts the widget", async () => {
    const request = await retryAfterFailure();
    field.focus();
    await settle(() => request.resolve(success));
    expect(widget()).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it("does not move focus when the first load mounts the widget", async () => {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    expect(widget()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("does not move focus when the first load fails without a retry", async () => {
    const first = pendingChallenge();
    await render();
    await settle(() => first.reject(new TypeError("Failed to fetch")));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("BotCheckWidget — focus on the slow note's reload button", () => {
  /** Yavaşlık notu çıktı, klavye odağı notun "Sayfayı yenile" düğmesinde; istek bekler. */
  async function focusSlowNoteButton() {
    const request = pendingChallenge();
    await render();
    await advance(BOT_CHECK_SLOW_MS);
    const reload = slowNote()!.querySelector("button")!;
    expect(reload.textContent).toBe(STALE_DEPLOY_ACTION);
    reload.focus();
    expect(document.activeElement).toBe(reload);
    return request;
  }

  it("moves focus to the box itself when the widget arrives", async () => {
    const request = await focusSlowNoteButton();
    await settle(() => request.resolve(success));
    expect(widget()).not.toBeNull();
    expect(slowNote()).toBeNull();
    expect(document.activeElement).toBe(box());
    // Kutu yalnız programla odaklanır, Tab sırasına girmez.
    expect(box().tabIndex).toBe(-1);
    // Odak düştüğünde ekran okuyucu kutuyu adıyla duyurur.
    expect(box().getAttribute("role")).toBe("group");
    expect(box().getAttribute("aria-label")).toBe("Bot doğrulaması");
  });

  it("moves focus to the new “Tekrar dene” button on a retryable error", async () => {
    const request = await focusSlowNoteButton();
    await settle(() => request.reject(new TypeError("Failed to fetch")));
    expect(document.activeElement).toBe(button("Tekrar dene"));
  });

  it("moves focus to the stale notice's reload button", async () => {
    const request = await focusSlowNoteButton();
    await settle(() => request.reject(unrecognized()));
    const reload = reloadNotice()!.querySelector("button");
    expect(reload).not.toBeNull();
    expect(document.activeElement).toBe(reload);
  });

  it("leaves focus alone when the student moved on to a field before the result", async () => {
    const request = await focusSlowNoteButton();
    field.focus();
    await settle(() => request.resolve(success));
    expect(document.activeElement).toBe(field);
  });
});

describe("BotCheckWidget — focus on an expired challenge refresh", () => {
  /** Widget kuruldu, odak eski widget'ın içinde; süre dolar, yeni istek bekler. */
  async function expireWithFocusInWidget() {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    const oldWidget = widget()!;
    // happy-dom tanımadığı öğeyi odaklamaz; kutucuğun yerine bir düğme konur.
    const checkbox = document.createElement("button");
    oldWidget.append(checkbox);
    checkbox.focus();
    expect(document.activeElement).toBe(checkbox);
    const request = pendingChallenge();
    await settle(() => oldWidget.dispatchEvent(new CustomEvent("statechange", { detail: { state: "expired" } })));
    return { oldWidget, request };
  }

  it("moves focus from the old widget into the box when the new one replaces it", async () => {
    const { oldWidget, request } = await expireWithFocusInWidget();
    await settle(() => request.resolve(success));
    expect(widget()).not.toBe(oldWidget);
    expect(document.activeElement).toBe(box());
  });

  it("moves focus to “Tekrar dene” when the refresh fails", async () => {
    const { request } = await expireWithFocusInWidget();
    await settle(() => request.reject(new TypeError("Failed to fetch")));
    expect(document.activeElement).toBe(button("Tekrar dene"));
  });

  it("leaves focus in a field outside the box", async () => {
    const { request } = await expireWithFocusInWidget();
    field.focus();
    await settle(() => request.resolve(success));
    expect(document.activeElement).toBe(field);
  });
});

describe("BotCheckWidget — polite live region", () => {
  it("does not announce “Doğrulama hazırlanıyor…” again after a slow success", async () => {
    const request = pendingChallenge();
    await render();
    expect(liveText()).toBe("Doğrulama hazırlanıyor…");
    await advance(BOT_CHECK_SLOW_MS);
    expect(liveText()).toBe(BOT_CHECK_SLOW_MESSAGE);
    await settle(() => request.resolve(success));
    expect(widget()).not.toBeNull();
    expect(liveText()).toBe("");
    await settle(() => widget()!.dispatchEvent(new CustomEvent("statechange", { detail: { state: "verifying" } })));
    expect(liveText()).toBe("Doğrulanıyor…");
    await settle(() => widget()!.dispatchEvent(
      new CustomEvent("statechange", { detail: { state: "verified", payload: "p" } }),
    ));
    expect(liveText()).toBe("Doğrulandı");
  });

  it("announces “Doğrulama hazırlanıyor…” again when an expired challenge is refreshed", async () => {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    expect(liveText()).toBe("");
    pendingChallenge();
    await settle(() => widget()!.dispatchEvent(new CustomEvent("statechange", { detail: { state: "expired" } })));
    expect(liveText()).toBe("Doğrulama hazırlanıyor…");
  });
});

describe("BotCheckWidget — visible loading text", () => {
  const visibleLoading = () =>
    [...host.querySelectorAll("p:not(.sr-only)")].filter((item) => item.textContent === "Doğrulama hazırlanıyor…");

  it("hides “Doğrulama hazırlanıyor…” once the widget is mounted", async () => {
    const request = pendingChallenge();
    await render();
    expect(visibleLoading()).toHaveLength(1);
    await settle(() => request.resolve(success));
    expect(widget()).not.toBeNull();
    expect(box().dataset.state).toBe("loading");
    expect(visibleLoading()).toHaveLength(0);
  });

  it("shows it again while an expired challenge is refreshed", async () => {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    expect(visibleLoading()).toHaveLength(0);
    pendingChallenge();
    await settle(() => widget()!.dispatchEvent(new CustomEvent("statechange", { detail: { state: "expired" } })));
    expect(visibleLoading()).toHaveLength(1);
  });
});

describe("BotCheckWidget — retryable error announced once", () => {
  const rateLimited = "Çok fazla doğrulama isteği. Biraz bekleyip tekrar dene.";
  const announcers = () => [...host.querySelectorAll('[aria-live], [role="alert"]')];

  it.each([
    ["a failed request", () => mocks.requestBotChallenge.mockRejectedValueOnce(new TypeError("Failed to fetch")), null],
    [
      "a rate limit",
      () => mocks.requestBotChallenge.mockResolvedValueOnce({
        ok: false,
        error: { code: "rate_limited", message: rateLimited },
      }),
      rateLimited,
    ],
  ])("reads the error of %s only from the alert", async (_label, arrange, message) => {
    arrange();
    await render();
    await advance(0);
    expect(liveText()).toBe("");
    const alert = host.querySelector('[role="alert"]')!;
    const text = message ?? "Doğrulama yüklenemedi. Bağlantını kontrol edip tekrar dene.";
    expect(alert.textContent).toContain(text);
    expect(announcers().filter((region) => region.textContent?.includes(text))).toHaveLength(1);
  });

  it("reads the widget's own error only from the alert", async () => {
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render();
    await advance(0);
    await settle(() => widget()!.dispatchEvent(new CustomEvent("statechange", { detail: { state: "error" } })));
    expect(box().dataset.state).toBe("error");
    expect(liveText()).toBe("");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Doğrulama yüklenemedi.");
  });
});

describe("BotCheckWidget — superseded runs", () => {
  it("ignores a late result from a run that a newer one replaced", async () => {
    const old = pendingChallenge();
    await render(0);
    const current = pendingChallenge();
    await render(1);

    // Eski açılışın her sonucu atılır: ne uyarı ne widget ne de odak değişir.
    await settle(() => old.reject(unrecognized()));
    expect(reloadNotice()).toBeNull();
    expect(box().dataset.state).toBe("loading");
    await settle(() => old.resolve(success));
    expect(widget()).toBeNull();

    await settle(() => current.resolve(success));
    expect(widget()).not.toBeNull();
    expect(box().dataset.state).toBe("loading");
  });

  it("ignores state changes from the widget of a replaced run", async () => {
    const onPayload = vi.fn<(payload: string) => void>();
    mocks.requestBotChallenge.mockResolvedValueOnce(success);
    await render(0, onPayload);
    await advance(0);
    const oldWidget = widget()!;
    pendingChallenge();
    await render(1, onPayload);
    expect(widget()).toBeNull();
    onPayload.mockClear();

    await settle(() => oldWidget.dispatchEvent(
      new CustomEvent("statechange", { detail: { state: "verified", payload: "eski" } }),
    ));
    expect(onPayload).not.toHaveBeenCalled();
    expect(box().dataset.state).toBe("loading");
  });
});
