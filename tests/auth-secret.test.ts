import { describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ default: () => ({ handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next-auth/providers/credentials", () => ({ default: (c: unknown) => c }));

describe("authSecret", async () => {
  const { authSecret } = await import("@/lib/auth");
  it("AUTH_SECRET prioritaire", () => {
    expect(authSecret({ AUTH_SECRET: "s", NODE_ENV: "production" })).toBe("s");
  });
  it("jamais de secret de développement en production", () => {
    expect(authSecret({ NODE_ENV: "production" })).toBeUndefined();
  });
  it("secret de développement fixe hors production", () => {
    expect(authSecret({ NODE_ENV: "development" })).toMatch(/developpement/);
  });
});
