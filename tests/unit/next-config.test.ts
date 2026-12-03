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
  it("keeps Server Action bodies small because screenshots use the dedicated read route", () => {
    expect(nextConfig.experimental?.serverActions?.bodySizeLimit).toBe("100kb");
  });

  it("allows same-origin blob workers for the ALTCHA widget without WebAssembly or any CDN", async () => {
    const csp = await cspDirectives();
    // PBKDF2 WebCrypto ile çözülür; WASM derlemesine izin verilmez.
    expect(csp.get("script-src")).not.toContain("'wasm-unsafe-eval'");
    expect(csp.get("worker-src")).toEqual(["'self'", "blob:"]);
  });

  it("lets the browser talk to our own origin only (no third-party hosts, no Cloudflare)", async () => {
    const csp = await cspDirectives();
    const sources = [...csp.values()].flat();
    expect(sources.filter((source) => /^(https?:|wss?:\/\/|\*)/.test(source) || source.includes("."))).toEqual([]);
    expect(csp.get("connect-src")?.filter((source) => source !== "ws:")).toEqual(["'self'"]);
    expect(csp.get("script-src")?.filter((source) => source !== "'unsafe-eval'")).toEqual([
      "'self'", "'unsafe-inline'",
    ]);
    expect(csp.get("frame-src")).toEqual(["'none'"]);
    expect(sources.join(" ")).not.toMatch(/cloudflare|challenges/);
  });

  it("serves cover images from our own origin only (no Spotify image hosts)", async () => {
    const csp = await cspDirectives();
    expect(csp.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    const all = [...csp.values()].flat().join(" ");
    expect(all).not.toMatch(/scdn\.co|spotifycdn\.com/);
  });
});
