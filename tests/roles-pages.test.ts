import { describe, expect, it } from "vitest";
import { canSee } from "@/lib/roles";

describe("canSee (accès aux écrans côté serveur)", () => {
  it("ops ne voit pas /parametres ; admin et direction oui", () => {
    expect(canSee("ops", "/parametres")).toBe(false);
    expect(canSee("admin", "/parametres")).toBe(true);
    expect(canSee("direction", "/parametres")).toBe(true);
  });
  it("sous-page /comptes/[id] suit /comptes", () => {
    expect(canSee("ops", "/comptes/abc")).toBe(true);
  });
  it("direction ne saisit pas de relevé ; ops ne voit pas le pipeline", () => {
    expect(canSee("direction", "/releve")).toBe(false);
    expect(canSee("ops", "/pipeline")).toBe(false);
  });
  it("écran inconnu ou préfixe trompeur refusé", () => {
    expect(canSee("admin", "/inconnu")).toBe(false);
    expect(canSee("admin", "/comptesxyz")).toBe(false);
  });
});
