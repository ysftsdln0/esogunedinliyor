import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StoryError } from "@/components/story/StoryStates";
import { STALE_DEPLOY_RELOAD_HINT } from "@/lib/stale-deploy";

const html = (text: string) => text.replace(/&/g, "&amp;");
const occurrences = (markup: string, text: string) => markup.split(html(text)).length - 1;

describe("story stale card", () => {
  it("says 'Site güncellendi' once on the story stale card", () => {
    const markup = renderToStaticMarkup(createElement(StoryError, { message: "x", staleDeploy: true, onRetry: () => undefined }));
    expect(occurrences(markup, "Site güncellendi")).toBe(1);
    expect(markup).toMatch(/<h1[^>]*>Site güncellendi<\/h1>/);
    expect(markup).toContain(html(STALE_DEPLOY_RELOAD_HINT));
    expect(markup).toContain('data-testid="stale-deploy-notice"');
    expect(markup).toContain("Sayfayı yenile");
    expect(markup).not.toContain("Tekrar dene");
  });
});
