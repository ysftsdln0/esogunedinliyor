import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { STALE_DEPLOY_MESSAGE, STALE_DEPLOY_RELOAD_HINT, UPLOAD_RELOAD_NOTE } from "@/lib/stale-deploy";

const html = (text: string) => text.replace(/&/g, "&amp;");

describe("StaleDeployNotice", () => {
  it("keeps the full message by default and shows an optional data-loss line", () => {
    expect(STALE_DEPLOY_MESSAGE).toBe(`Site güncellendi. ${STALE_DEPLOY_RELOAD_HINT}`);
    const plain = renderToStaticMarkup(createElement(StaleDeployNotice));
    expect(plain).toContain(html(STALE_DEPLOY_MESSAGE));
    expect(plain).not.toContain(html(UPLOAD_RELOAD_NOTE));

    const upload = renderToStaticMarkup(createElement(StaleDeployNotice, { detail: UPLOAD_RELOAD_NOTE }));
    expect(UPLOAD_RELOAD_NOTE).toBe("Yenileyince seçtiğin görselleri yeniden eklemen gerekecek.");
    expect(upload).toContain(html(UPLOAD_RELOAD_NOTE));
  });

  it("replaces the message when the screen's heading already says the site was updated", () => {
    const markup = renderToStaticMarkup(createElement(StaleDeployNotice, { message: STALE_DEPLOY_RELOAD_HINT }));
    expect(markup).toContain(html(STALE_DEPLOY_RELOAD_HINT));
    expect(markup).not.toContain("Site güncellendi");
  });
});
