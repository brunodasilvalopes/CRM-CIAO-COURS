import { describe, expect, it } from "vitest";
import { safeInternalPath } from "@/lib/safe-redirect";

describe("safeInternalPath (redirection après connexion)", () => {
  it("garde un chemin interne", () => {
    expect(safeInternalPath("/comptes/abc")).toBe("/comptes/abc");
  });
  it.each([undefined, null, 3, "", "https://evil.example.com", "//evil.example.com", "/\\evil.example.com", "/login", "/api/health"])(
    "refuse %s → /",
    (v) => {
      expect(safeInternalPath(v)).toBe("/");
    },
  );
});
