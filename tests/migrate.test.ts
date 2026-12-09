import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applySchema, runMigrate, splitSql } from "@/db/migrate";
import { FakeClient } from "./helpers/fake-client";

const schema = readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");

describe("splitSql", () => {
  const statements = splitSql(schema);

  it("aucune instruction ne commence par -- ni ne contient de commentaire", () => {
    for (const s of statements) {
      expect(s.startsWith("--")).toBe(false);
      expect(s).not.toMatch(/--/);
      expect(s.trim()).toBe(s);
      expect(s.endsWith(";")).toBe(false);
    }
  });

  it("garde le contenu des chaînes (-- et ; entre quotes)", () => {
    expect(splitSql("SELECT 'a;b--c' AS x; SELECT 2 -- fin\n;")).toEqual(["SELECT 'a;b--c' AS x", "SELECT 2"]);
    expect(splitSql("SELECT 'l''apostrophe; ok'")).toEqual(["SELECT 'l''apostrophe; ok'"]);
  });

  it("ordre : 9 tables, index, INSERT, 7 vues d'entités + 4 vues métier, droits de l'analyste", () => {
    expect(statements[0]).toMatch(/^CREATE TABLE IF NOT EXISTS ciao_pro\.comptes_versions/);
    expect(statements.filter((s) => s.startsWith("CREATE TABLE IF NOT EXISTS"))).toHaveLength(9);
    expect(statements.filter((s) => s.startsWith("CREATE OR REPLACE VIEW"))).toHaveLength(11);
    const firstView = statements.findIndex((s) => s.startsWith("CREATE OR REPLACE VIEW"));
    const insert = statements.findIndex((s) => s.startsWith("INSERT INTO"));
    expect(insert).toBeLessThan(firstView);
    expect(statements.at(-1)).toMatch(/^GRANT SELECT \(/);
  });

  it("idempotent : pas de CREATE sans IF NOT EXISTS / OR REPLACE, INSERT avec ON CONFLICT DO NOTHING", () => {
    for (const s of statements.filter((x) => x.startsWith("CREATE"))) expect(s).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS|^CREATE OR REPLACE VIEW/);
    expect(statements.find((s) => s.startsWith("INSERT"))).toMatch(/ON CONFLICT \(cle, version\) DO NOTHING$/);
  });

  it("statut `contacte` : la contrainte est reposée (DROP IF EXISTS puis ADD) pour les bases existantes", () => {
    const drop = statements.findIndex((s) => /^ALTER TABLE ciao_pro\.comptes_versions DROP CONSTRAINT IF EXISTS statut_valide$/.test(s));
    const add = statements.findIndex((s) => s.startsWith("ALTER TABLE ciao_pro.comptes_versions ADD CONSTRAINT statut_valide"));
    expect(drop).toBeGreaterThan(0);
    expect(add).toBe(drop + 1);
    expect(statements[add]).toContain("'contacte'");
  });

  it("l'analyste n'a aucun accès à la table des salles (dirigeants, emails)", () => {
    const grants = statements.filter((s) => s.startsWith("GRANT SELECT")).join("\n");
    expect(grants).not.toMatch(/salles/);
  });

  it("aucun UPDATE ni DELETE dans le schéma", () => {
    for (const s of statements) expect(s).not.toMatch(/^(UPDATE|DELETE)\b/);
  });

  it("l'analyste ne reçoit SELECT que sur la liste blanche (leads_entrants sans email ni contenu)", () => {
    const grants = statements.filter((s) => s.startsWith("GRANT SELECT")).join("\n");
    expect(grants).not.toMatch(/contacts|_versions|ciao_pro\.comptes\b/);
    for (const o of ["v_comptes", "v_rythme", "v_relances", "v_kpi_semaine", "commandes", "releves", "activites", "agent_actions", "parametres", "leads_entrants"]) {
      expect(grants).toContain(`ciao_pro.${o}`);
    }
    const leads = statements.find((s) => s.includes("ON ciao_pro.leads_entrants TO analyste"))!;
    expect(leads).not.toMatch(/expediteur_email|expediteur_nom|contenu/);
  });
});

describe("applySchema", () => {
  it("exécute chaque instruction une fois, dans l'ordre", async () => {
    const client = new FakeClient();
    const n = await applySchema(client, schema);
    expect(n).toBe(splitSql(schema).length);
    expect(client.commands).toHaveLength(n);
    expect(client.commands[0]).toMatch(/^CREATE TABLE/);
  });
});

describe("runMigrate sans base", () => {
  it("DATABASE_URL manquant : code 1, message clair", async () => {
    const errors: string[] = [];
    const code = await runMigrate({}, { error: (m) => errors.push(m), log: () => {} });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/DATABASE_URL manquant/);
  });
});
