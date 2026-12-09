import { describe, expect, it } from "vitest";
import { addDays, calendarDaysBetween, parisDateToInstant, parisDay, toDate } from "@/lib/rules/dates";

describe("dates calendaires Europe/Paris", () => {
  it("parisDay : jour à Paris, pas en UTC", () => {
    // 23 h 30 UTC le 9 décembre = 00 h 30 le 10 à Paris (hiver, UTC+1)
    expect(parisDay(new Date("2026-12-09T23:30:00Z"))).toBe("2026-12-10");
    // 22 h 30 UTC le 9 juillet = 00 h 30 le 10 à Paris (été, UTC+2)
    expect(parisDay(new Date("2026-07-09T22:30:00Z"))).toBe("2026-07-10");
    expect(parisDay(new Date("2026-07-09T21:30:00Z"))).toBe("2026-07-09");
  });

  it("borne calendaire : 23 h → 1 h le lendemain (heure de Paris) = 1 jour", () => {
    const a = new Date("2026-12-09T22:00:00Z"); // 23 h Paris le 9
    const b = new Date("2026-12-10T00:00:00Z"); // 1 h Paris le 10
    expect(calendarDaysBetween(a, b)).toBe(1);
  });

  it("même jour à Paris (1 h → 23 h) = 0 jour, même si 22 h d'écart", () => {
    expect(calendarDaysBetween(new Date("2026-12-09T00:00:00Z"), new Date("2026-12-09T22:00:00Z"))).toBe(0);
  });

  it("23 h 30 UTC n'est pas le même jour qu'à 22 h 30 UTC la veille de Paris… (UTC ≠ Paris)", () => {
    // Même jour UTC (le 9), mais jours différents à Paris (le 9 puis le 10).
    expect(calendarDaysBetween(new Date("2026-12-09T10:00:00Z"), new Date("2026-12-09T23:30:00Z"))).toBe(1);
  });

  it("passage à l'heure d'été (29 mars 2026) : 2 jours calendaires restent 2", () => {
    expect(calendarDaysBetween(new Date("2026-03-28T11:00:00Z"), new Date("2026-03-30T10:00:00Z"))).toBe(2);
  });

  it("différence négative si b avant a", () => {
    expect(calendarDaysBetween(new Date("2026-12-10T10:00:00Z"), new Date("2026-12-07T10:00:00Z"))).toBe(-3);
  });

  it("addDays sur un jour YYYY-MM-DD, y compris fin de mois et nombres négatifs", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-09", 0)).toBe("2026-12-09");
  });

  it("toDate : Date, epoch ms, ISO avec fuseau, texte ClickHouse sans fuseau = heure de Paris", () => {
    const d = new Date("2026-12-09T10:00:00Z");
    expect(toDate(d)?.getTime()).toBe(d.getTime());
    expect(toDate(d.getTime())?.getTime()).toBe(d.getTime());
    expect(toDate(String(d.getTime()))?.getTime()).toBe(d.getTime());
    expect(toDate("2026-12-09T10:00:00.000Z")?.getTime()).toBe(d.getTime());
    // ClickHouse renvoie les DateTime64(3, 'Europe/Paris') en heure de Paris, sans fuseau.
    expect(toDate("2026-12-09 11:00:00.000")?.toISOString()).toBe("2026-12-09T10:00:00.000Z");
    expect(toDate("2026-07-09 11:00:00")?.toISOString()).toBe("2026-07-09T09:00:00.000Z");
    expect(toDate("2026-07-09")?.toISOString()).toBe("2026-07-08T22:00:00.000Z");
  });

  it("toDate : null, vide ou illisible → null", () => {
    expect(toDate(null)).toBeNull();
    expect(toDate(undefined)).toBeNull();
    expect(toDate("")).toBeNull();
    expect(toDate("pas une date")).toBeNull();
    expect(toDate(Number.NaN)).toBeNull();
    expect(toDate(new Date("x"))).toBeNull();
    expect(toDate("2026-02-30")).toBeNull();
  });

  it("parisDateToInstant : aujourd'hui → maintenant ; autre jour → midi à Paris ; format invalide → null", () => {
    const now = new Date("2026-12-09T08:15:00Z");
    expect(parisDateToInstant("2026-12-09", now)?.getTime()).toBe(now.getTime());
    expect(parisDateToInstant("2026-12-01", now)?.toISOString()).toBe("2026-12-01T11:00:00.000Z");
    expect(parisDateToInstant("01/12/2026", now)).toBeNull();
    expect(parisDateToInstant("2026-13-01", now)).toBeNull();
  });
});
