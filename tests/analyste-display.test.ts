import { describe, expect, it } from "vitest";
import { display, toCsv } from "@/app/(app)/analyste/chat";

describe("tableau de l'analyste", () => {
  it("arrondit les décimaux longs à l'affichage, garde le reste tel quel", () => {
    expect(display("0.45454545454545453")).toBe("0,45");
    expect(display("1.4")).toBe("1,4");
    expect(display("75011")).toBe("75011");
    expect(display(null)).toBe("");
  });
  it("le CSV garde la valeur brute", () => {
    expect(toCsv({ colonnes: ["j"], lignes: [["0.45454545454545453"]] })).toContain("0.45454545454545453");
  });
});
