import { describe, expect, it } from "vitest";
import { assertFinal } from "@/lib/clickhouse";
import { QUERIES, placeholders } from "@/lib/queries";
import { runDbCheck } from "@/scripts/db-check";
import { FakeClient } from "./helpers/fake-client";

describe("lib/queries.ts", () => {
  it("au moins une requête, noms uniques", () => {
    expect(QUERIES.length).toBeGreaterThan(0);
    const names = QUERIES.map((q) => q.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(QUERIES.filter((q) => !q.allVersions).map((q) => [q.name, q] as const))("%s : FINAL sur les tables versionnées, paramètres d'exemple complets", (_n, q) => {
    expect(() => assertFinal(q.sql)).not.toThrow();
    expect(Object.keys(q.params).sort()).toEqual(placeholders(q.sql).sort());
  });

  it("placeholders lit {nom:Type}", () => {
    expect(placeholders("SELECT {a:String}, {b: UInt32}, {a:String}")).toEqual(["a", "b"]);
  });
});

describe("runDbCheck", () => {
  const io = () => {
    const out: string[] = [];
    return { out, io: { log: (m: string) => out.push(m), error: (m: string) => out.push(m) } };
  };

  it("sans base : CLICKHOUSE_URL manquant, code 1", async () => {
    const { out, io: o } = io();
    expect(await runDbCheck({}, o)).toBe(1);
    expect(out.join("\n")).toMatch(/CLICKHOUSE_URL manquant/);
  });

  it("avec un faux client cohérent : migrate ×2, seed ×2, requêtes OK, code 0", async () => {
    const client = new FakeClient();
    client.onQuery = (q) => {
      if (/count\(\)/.test(q.query)) return [{ n: "30", u: "30" }];
      return [];
    };
    const { out, io: o } = io();
    const code = await runDbCheck({ CLICKHOUSE_READONLY_PASSWORD: "x" }, o, client);
    expect(out.join("\n")).not.toMatch(/KO/);
    expect(code).toBe(0);
    expect(client.commands.filter((c) => c.startsWith("CREATE DATABASE"))).toHaveLength(2);
    for (const q of QUERIES) expect(out.join("\n")).toContain(`OK  ${q.name}`);
  });

  it("doublons détectés (count ≠ ids distincts) : KO, code 1", async () => {
    const client = new FakeClient();
    client.onQuery = (q) => (/count\(\)/.test(q.query) ? [{ n: "31", u: "30" }] : []);
    const { out, io: o } = io();
    expect(await runDbCheck({ CLICKHOUSE_READONLY_PASSWORD: "x" }, o, client)).toBe(1);
    expect(out.join("\n")).toMatch(/KO.*doublon/);
  });

  it("une requête qui échoue : KO affiché, les autres continuent, code 1", async () => {
    const client = new FakeClient();
    const failing = QUERIES[0].name;
    client.onQuery = (q) => {
      if (q.query === QUERIES[0].sql) throw new Error("Unknown column");
      if (/count\(\)/.test(q.query)) return [{ n: "1", u: "1" }];
      return [];
    };
    const { out, io: o } = io();
    expect(await runDbCheck({ CLICKHOUSE_READONLY_PASSWORD: "x" }, o, client)).toBe(1);
    const text = out.join("\n");
    expect(text).toContain(`KO  ${failing}`);
    if (QUERIES.length > 1) expect(text).toContain(`OK  ${QUERIES[1].name}`);
  });
});
