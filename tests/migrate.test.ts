import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applySchema, prepareSchema, runMigrate, splitSql } from "@/clickhouse/migrate";
import { FakeClient } from "./helpers/fake-client";

const schema = readFileSync(path.join(__dirname, "..", "clickhouse", "schema.sql"), "utf8");

describe("splitSql", () => {
  const statements = splitSql(schema);

  it("donne exactement les 27 instructions du schéma", () => {
    // 1 base + 8 tables + 1 INSERT + 4 vues + 1 utilisateur + 12 GRANT
    expect(statements).toHaveLength(27);
  });

  it("aucune instruction ne commence par -- ni ne contient de commentaire", () => {
    for (const s of statements) {
      expect(s.startsWith("--")).toBe(false);
      expect(s).not.toMatch(/--/);
      expect(s.trim()).toBe(s);
      expect(s.endsWith(";")).toBe(false);
    }
  });

  it("le ; du commentaire « remplacer le mot de passe ; sur ClickHouse Cloud » ne coupe rien", () => {
    expect(statements.some((s) => s.includes("ClickHouse Cloud"))).toBe(false);
    expect(statements.filter((s) => s.startsWith("CREATE USER"))).toHaveLength(1);
  });

  it("garde le contenu des chaînes (-- et ; entre quotes)", () => {
    expect(splitSql("SELECT 'a;b--c' AS x; SELECT 2 -- fin\n;")).toEqual(["SELECT 'a;b--c' AS x", "SELECT 2"]);
    expect(splitSql("SELECT 'l''apostrophe; ok'")).toEqual(["SELECT 'l''apostrophe; ok'"]);
  });

  it("ordre : base, puis tables, INSERT, vues, utilisateur, GRANT", () => {
    expect(statements[0]).toMatch(/^CREATE DATABASE/);
    expect(statements.filter((s) => s.startsWith("CREATE TABLE"))).toHaveLength(8);
    expect(statements.filter((s) => s.startsWith("CREATE OR REPLACE VIEW"))).toHaveLength(4);
    expect(statements.filter((s) => s.startsWith("GRANT"))).toHaveLength(12);
  });
});

describe("prepareSchema", () => {
  it("remplace CHANGER_MOI par le mot de passe, apostrophes échappées", () => {
    const out = prepareSchema(schema, "a'b\\c");
    expect(out).not.toContain("CHANGER_MOI");
    expect(out).toContain("BY 'a\\'b\\\\c'");
  });

  it("refuse un mot de passe vide", () => {
    expect(() => prepareSchema(schema, "")).toThrow(/CLICKHOUSE_READONLY_PASSWORD/);
  });
});

describe("applySchema", () => {
  it("exécute chaque instruction une fois, dans l'ordre", async () => {
    const client = new FakeClient();
    const n = await applySchema(client, prepareSchema(schema, "secret-de-test"));
    expect(n).toBe(27);
    expect(client.commands).toHaveLength(27);
    expect(client.commands[0]).toMatch(/^CREATE DATABASE/);
  });
});

describe("runMigrate sans base", () => {
  it("CLICKHOUSE_URL manquant : code 1, message clair", async () => {
    const errors: string[] = [];
    const code = await runMigrate({}, { error: (m) => errors.push(m), log: () => {} });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/CLICKHOUSE_URL manquant/);
  });

  it("URL présente mais mot de passe lecture seule absent : code 1", async () => {
    const errors: string[] = [];
    const code = await runMigrate({ CLICKHOUSE_URL: "http://localhost:1" }, { error: (m) => errors.push(m), log: () => {} });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/CLICKHOUSE_READONLY_PASSWORD manquant/);
  });
});
