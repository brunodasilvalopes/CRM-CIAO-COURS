/** Choix du profil : l'action transmet le profil choisi et une redirection interne sûre. */
import { describe, expect, it, vi } from "vitest";

const calls: unknown[] = [];
vi.mock("@/lib/auth", () => ({
  signIn: async (...args: unknown[]) => {
    calls.push(args);
  },
}));

const { chooseProfile } = await import("@/app/(auth)/login/actions");

describe("chooseProfile (server action)", () => {
  it("connecte le profil choisi, sans mot de passe, et refuse une redirection externe", async () => {
    const fd = new FormData();
    fd.set("email", "ops@example.com");
    fd.set("from", "https://evil.example");
    await chooseProfile(fd);
    const [provider, opts] = calls[0] as [string, { email: string; redirectTo: string }];
    expect(provider).toBe("credentials");
    expect(opts.email).toBe("ops@example.com");
    expect(opts.redirectTo.startsWith("/")).toBe(true);
  });
});
