/** Après un échec de connexion, l'action renvoie l'email saisi pour qu'il reste dans le champ. */
import { describe, expect, it, vi } from "vitest";

class FakeAuthError extends Error {}
vi.mock("next-auth", () => ({ AuthError: FakeAuthError }));
vi.mock("@/lib/auth", () => ({
  signIn: async () => {
    throw new FakeAuthError("CredentialsSignin");
  },
}));
vi.mock("@/lib/users", () => ({ loadUsers: () => ({ demo: true, users: [] }) }));

const { login } = await import("@/app/(auth)/login/actions");

describe("login (server action)", () => {
  it("mauvais mot de passe : message d'erreur et email conservé", async () => {
    const fd = new FormData();
    fd.set("email", "ops@example.com");
    fd.set("password", "mauvais");
    fd.set("from", "/comptes");
    expect(await login({}, fd)).toEqual({ error: "Email ou mot de passe incorrect.", email: "ops@example.com" });
  });
});
