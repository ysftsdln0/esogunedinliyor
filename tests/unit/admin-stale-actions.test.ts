import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { submitAdminLogin, submitAdminLogout } from "@/components/panel/stale-guarded-actions";
import { loginAdmin, logoutAdmin } from "@/server/actions/admin";

vi.mock("@/server/actions/admin", () => ({ loginAdmin: vi.fn(), logoutAdmin: vi.fn() }));

/** Next istemcisinin, sunucu `x-nextjs-action-not-found: 1` döndürünce fırlattığı hata. */
const unrecognized = () => new UnrecognizedActionError('Server Action "abc" was not found on the server.');

/** `redirect()`'in fırlattığı gerçek Next yönlendirme hatası. */
function redirectError(): unknown {
  try {
    redirect("/panel");
  } catch (error) {
    return error;
  }
  throw new Error("redirect() fırlatmadı");
}

describe("admin login and logout wrappers", () => {
  it("turn only the unrecognised-action error into the stale state", async () => {
    vi.mocked(loginAdmin).mockRejectedValueOnce(unrecognized());
    await expect(submitAdminLogin(null, new FormData())).resolves.toBe("stale_deploy");

    const onStale = vi.fn();
    vi.mocked(logoutAdmin).mockRejectedValueOnce(unrecognized());
    await expect(submitAdminLogout(onStale)).resolves.toBeUndefined();
    expect(onStale).toHaveBeenCalledOnce();
  });

  it("rethrow Next redirect errors untouched", async () => {
    const error = redirectError();
    expect(isRedirectError(error)).toBe(true);

    vi.mocked(loginAdmin).mockRejectedValueOnce(error);
    await expect(submitAdminLogin(null, new FormData())).rejects.toBe(error);

    const onStale = vi.fn();
    vi.mocked(logoutAdmin).mockRejectedValueOnce(error);
    await expect(submitAdminLogout(onStale)).rejects.toBe(error);
    expect(onStale).not.toHaveBeenCalled();
  });

  it("rethrow other failures untouched", async () => {
    const error = new TypeError("Failed to fetch");
    vi.mocked(loginAdmin).mockRejectedValueOnce(error);
    await expect(submitAdminLogin(null, new FormData())).rejects.toBe(error);
    vi.mocked(logoutAdmin).mockRejectedValueOnce(error);
    await expect(submitAdminLogout(vi.fn())).rejects.toBe(error);
  });

  it("sends a fresh login state after a stale attempt", async () => {
    vi.mocked(loginAdmin).mockResolvedValueOnce(null);
    await submitAdminLogin("stale_deploy", new FormData());
    expect(vi.mocked(loginAdmin).mock.lastCall?.[0]).toBeNull();
  });
});
