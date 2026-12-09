import { describe, expect, it } from "vitest";
import {
  DISPOSABLE_DOMAINS,
  checkLeadQuality,
  dedupeKey,
  emailDomain,
  isDisposableEmail,
  isValidEmail,
  isCityIncoherent,
  normalizeText,
} from "@/lib/rules/quality";

describe("isValidEmail", () => {
  it.each(["gerant@example.com", "a.b+c@sous.example.fr", "x_y@example.co"])("accepte %s", (e) => {
    expect(isValidEmail(e)).toBe(true);
  });
  it.each(["", "contact@", "@example.com", "pas-un-email", "a@b", "x@@example.com", "nom example.com", "a@exa mple.com", "a@.com", "a@example..com"])(
    "refuse « %s »",
    (e) => {
      expect(isValidEmail(e)).toBe(false);
    },
  );
});

describe("isDisposableEmail", () => {
  it("contient les domaines cités par la spec", () => {
    for (const d of ["yopmail.com", "trashmail.com", "10minutemail.com", "jetable.org", "mailinator.com", "guerrillamail.com"]) {
      expect(DISPOSABLE_DOMAINS).toContain(d);
    }
  });
  it("détecte domaine et sous-domaine, insensible à la casse", () => {
    expect(isDisposableEmail("x@YOPMAIL.com")).toBe(true);
    expect(isDisposableEmail("x@mx.mailinator.com")).toBe(true);
    expect(isDisposableEmail("x@example.com")).toBe(false);
    expect(isDisposableEmail("x@notyopmail.com")).toBe(false);
  });
  it("emailDomain", () => {
    expect(emailDomain(" A@Example.COM ")).toBe("example.com");
    expect(emailDomain("pas-un-email")).toBeNull();
  });
});

describe("normalisation et dédoublonnage", () => {
  it("normalizeText retire accents, casse, ponctuation et espaces multiples", () => {
    expect(normalizeText("  L'Usine — CrossFit  Saint-Étienne ")).toBe("l usine crossfit saint etienne");
  });
  it("dedupeKey : email d'abord, sinon nom + ville normalisés", () => {
    expect(dedupeKey({ email: "Gerant@Example.com", nom: "A", ville: "B" })).toBe("email:gerant@example.com");
    expect(dedupeKey({ email: "invalide", nom: "Salle Été", ville: "Lyon" })).toBe("nomville:salle ete|lyon");
    expect(dedupeKey({ email: null, nom: "", ville: "Lyon" })).toBeNull();
  });
});

describe("isCityIncoherent", () => {
  it("ville connue avec un code postal d'un autre département", () => {
    expect(isCityIncoherent("Paris", "69003")).toBe(true);
    expect(isCityIncoherent("Lyon", "69003")).toBe(false);
    expect(isCityIncoherent("Paris", "75011")).toBe(false);
  });
  it("code postal absent ou mal formé = incohérent ; ville inconnue = non jugée", () => {
    expect(isCityIncoherent("Lyon", "6900")).toBe(true);
    expect(isCityIncoherent("Villeneuve-Inconnue", "12345")).toBe(false);
    expect(isCityIncoherent("", "75001")).toBe(false);
  });
  it("Marseille 13, Nice 06, Ajaccio 2A", () => {
    expect(isCityIncoherent("Marseille", "13008")).toBe(false);
    expect(isCityIncoherent("Nice", "06000")).toBe(false);
    expect(isCityIncoherent("Ajaccio", "20000")).toBe(false);
  });
});

describe("checkLeadQuality", () => {
  const base = { email: "gerant@example.com", source: "salon", responsable: "lea@example.com", date: "2026-11-02" };
  it("lead complet : aucun problème", () => {
    expect(checkLeadQuality(base)).toEqual({ rejected: false, issues: [] });
  });
  it("jetable : rejeté", () => {
    expect(checkLeadQuality({ ...base, email: "a@yopmail.com" })).toEqual({ rejected: true, issues: ["email_jetable"] });
  });
  it("email invalide, source/responsable/date manquants : signalés", () => {
    const r = checkLeadQuality({ email: "x", source: " ", responsable: "", date: null });
    expect(r.rejected).toBe(false);
    expect(r.issues).toEqual(["email_invalide", "source_vide", "responsable_vide", "date_vide"]);
  });
  it("date illisible : date_invalide", () => {
    expect(checkLeadQuality({ ...base, date: "31/02/2026" }).issues).toEqual(["date_invalide"]);
  });
});
