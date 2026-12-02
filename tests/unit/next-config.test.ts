import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

async function cspDirectives(): Promise<Map<string, string[]>> {
  const routes = await nextConfig.headers?.();
  const csp = routes?.flatMap(({ headers }) => headers).find(({ key }) => key === "Content-Security-Policy")?.value ?? "";
  return new Map(csp.split(";").map((directive) => {
    const [name, ...sources] = directive.trim().split(/\s+/);
    return [name, sources];
  }));
}

describe("next.config security settings", () => {
  it("keeps Server Action bodies small because screenshots never reach the server", () => {
    expect(nextConfig.experimental?.serverActions?.bodySizeLimit).toBe("100kb");
  });

  it("allows same-origin WebAssembly OCR workers without any CDN", async () => {
    const csp = await cspDirectives();
    expect(csp.get("script-src")).toContain("'wasm-unsafe-eval'");
    expect(csp.get("worker-src")).toEqual(["'self'", "blob:"]);
    const allowedHosts = [...csp.values()].flat().filter((source) => source.startsWith("https://"));
    expect(allowedHosts.every((host) => host === "https://challenges.cloudflare.com")).toBe(true);
    expect(csp.get("connect-src")?.filter((source) => source !== "ws:")).toEqual([
      "'self'", "https://challenges.cloudflare.com",
    ]);
  });

  it("serves cover images from our own origin only (no Spotify image hosts)", async () => {
    const csp = await cspDirectives();
    expect(csp.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    const all = [...csp.values()].flat().join(" ");
    expect(all).not.toMatch(/scdn\.co|spotifycdn\.com/);
  });
});
