import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TABLES } from "@/lib/clickhouse";
import { analyzeLeads, buildImportRows, formatReport, parseCsv, runImport, summaryLine } from "@/scripts/import-leads";
import { FakeClient } from "./helpers/fake-client";

const fixturePath = path.join(__dirname, "fixtures", "leads-fictif.csv");
const csv = readFileSync(fixturePath, "utf8");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("parseCsv", () => {
  it("gère guillemets, virgules et guillemets doublés", () => {
    expect(parseCsv('a,b\n"x, y","il dit ""ok"""\n')).toEqual([{ a: "x, y", b: 'il dit "ok"' }]);
  });
  it("détecte le séparateur ; et le BOM", () => {
    expect(parseCsv("\uFEFFnom;ville\nA;Lyon\r\n")).toEqual([{ nom: "A", ville: "Lyon" }]);
  });
  it("normalise les en-têtes (casse, accents, espaces)", () => {
    expect(parseCsv("Nom du lieu,Ville\nA,B")).toEqual([{ nom_du_lieu: "A", ville: "B" }]);
  });
  it("refuse une ligne au nombre de colonnes incorrect", () => {
    expect(() => parseCsv("a,b\n1,2,3")).toThrow(/ligne 2/);
  });
});

describe("analyzeLeads sur la fixture fictive", () => {
  const r = analyzeLeads(parseCsv(csv));

  it("15 / 5 / 10 / 1 / 5 / 2", () => {
    expect(r.kept).toHaveLength(15);
    expect(r.invalidEmail).toHaveLength(5);
    expect(r.disposable).toHaveLength(10);
    expect(r.duplicates).toHaveLength(1);
    expect(r.emptySource).toHaveLength(5);
    expect(r.incoherentCity).toHaveLength(2);
    expect(summaryLine(r)).toBe("15 / 5 / 10 / 1 / 5 / 2");
  });

  it("fusionne le doublon dans la première ligne (champs vides complétés)", () => {
    const beta = r.kept.find((l) => l.email === "beta@example.com");
    expect(beta?.telephone).toBe("01 00 00 00 00");
    expect(beta?.nom).toBe("CrossFit Fictif Beta");
    expect(r.duplicates[0].line).toBe(17);
  });

  it("villes incohérentes : Iota (Paris 69002) et Mu (Lyon 75004)", () => {
    expect(r.incoherentCity.map((l) => l.nom).sort()).toEqual(["Iota Studio", "Mu Climb"]);
  });

  it("ignore la colonne goûts", () => {
    expect(r.ignoredColumns).toContain("gouts_preferes");
    for (const l of r.kept) expect(JSON.stringify(l)).not.toMatch(/rhubarbe|litchi/);
  });

  it("source vide → import_csv, signalée", () => {
    const gamma = r.kept.find((l) => l.nom === "Studio Gamma");
    expect(gamma?.source).toBe("import_csv");
    expect(gamma?.issues).toContain("source_vide");
  });

  it("le rapport cite les chiffres et les lignes", () => {
    const md = formatReport(r, "tests/fixtures/leads-fictif.csv", new Date("2026-12-09T10:00:00Z"));
    expect(md).toContain("15 / 5 / 10 / 1 / 5 / 2");
    expect(md).toMatch(/## Emails invalides.*\(5\)/);
    expect(md).toMatch(/ligne 17/);
  });

  it("particulier écarté", () => {
    const rows = parseCsv(
      "nom_lieu,email,ville,code_postal,segment,source,responsable,date_entree\nMoi,moi@example.com,Lyon,69001,particulier,formulaire,c@example.com,2026-10-01",
    );
    const res = analyzeLeads(rows);
    expect(res.kept).toHaveLength(0);
    expect(res.nonPro).toHaveLength(1);
  });

  it("colonne obligatoire absente : erreur explicite", () => {
    expect(() => analyzeLeads(parseCsv("nom,ville\nA,B"))).toThrow(/email/);
  });
});

describe("buildImportRows", () => {
  const r = analyzeLeads(parseCsv(csv));
  const now = new Date("2026-12-09T10:00:00Z");
  const rows = buildImportRows(r, now);

  it("15 comptes + 15 contacts complets, ids UUID stables", () => {
    expect(rows.comptes).toHaveLength(15);
    expect(rows.contacts).toHaveLength(15);
    const comptesCols = TABLES.comptes.columns.filter((c) => !TABLES.comptes.system.includes(c)).sort();
    for (const c of rows.comptes) {
      expect(Object.keys(c).sort()).toEqual(comptesCols);
      expect(c.id).toMatch(UUID);
      expect(c.statut).toBe("nouveau");
    }
    for (const c of rows.contacts) expect(c.compte_id).toMatch(UUID);
    expect(buildImportRows(r, new Date()).comptes.map((c) => c.id)).toEqual(rows.comptes.map((c) => c.id));
  });
});

describe("runImport", () => {
  it("--dry-run : aucune écriture, résumé affiché, code 0", async () => {
    const logs: string[] = [];
    const written: string[] = [];
    const code = await runImport([fixturePath, "--dry-run"], {}, {
      log: (m) => logs.push(m),
      error: (m) => logs.push(m),
      writeReport: (p) => written.push(p),
    });
    expect(code).toBe(0);
    expect(logs.join("\n")).toContain("15 / 5 / 10 / 1 / 5 / 2");
    expect(written).toHaveLength(1);
  });

  it("sans --dry-run et sans base : CLICKHOUSE_URL manquant, code 1", async () => {
    const errs: string[] = [];
    const code = await runImport([fixturePath], {}, { log: () => {}, error: (m) => errs.push(m), writeReport: () => {} });
    expect(code).toBe(1);
    expect(errs.join("\n")).toMatch(/CLICKHOUSE_URL manquant/);
  });

  it("fichier absent : code 1", async () => {
    const errs: string[] = [];
    const code = await runImport(["nexiste-pas.csv", "--dry-run"], {}, { log: () => {}, error: (m) => errs.push(m), writeReport: () => {} });
    expect(code).toBe(1);
    expect(errs.join("\n")).toMatch(/introuvable/);
  });

  it("avec un client : insère comptes et contacts en versions", async () => {
    const client = new FakeClient();
    const code = await runImport([fixturePath], {}, { log: () => {}, error: () => {}, writeReport: () => {}, client });
    expect(code).toBe(0);
    expect(client.inserts.map((i) => [i.table, i.values.length])).toEqual([
      ["ciao_pro.comptes", 15],
      ["ciao_pro.contacts", 15],
    ]);
  });
});
