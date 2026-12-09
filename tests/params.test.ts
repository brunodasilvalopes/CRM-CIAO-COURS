import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { parseParametresInsert } from "@/clickhouse/ddl";
import { PARAM_DEFAULTS } from "@/lib/params-defaults";
import { clearParamsCache, getParams, parseParams } from "@/lib/params";
import { FakeClient } from "./helpers/fake-client";

const schema = readFileSync(path.join(__dirname, "..", "clickhouse", "schema.sql"), "utf8");

describe("PARAM_DEFAULTS = INSERT de schema.sql", () => {
  it("mêmes clés, valeurs et hypothèses (doublon toléré : la dernière valeur gagne)", () => {
    const fromSql = parseParametresInsert(schema);
    const last = new Map<string, { valeur: string; hypothese: boolean }>();
    for (const p of fromSql) last.set(p.cle, { valeur: p.valeur, hypothese: p.hypothese });
    expect(Object.keys(PARAM_DEFAULTS).sort()).toEqual([...last.keys()].sort());
    for (const [cle, v] of last) expect(PARAM_DEFAULTS[cle as keyof typeof PARAM_DEFAULTS], cle).toEqual(v);
  });

  it("parseParametresInsert lit les 12 lignes", () => {
    expect(parseParametresInsert(schema)).toHaveLength(12);
  });
});

describe("parseParams", () => {
  it("types les valeurs par défaut", () => {
    const p = parseParams([]);
    expect(p.values.prix_pro_ht).toBe(1);
    expect(p.values.canettes_par_carton).toBe(24);
    expect(p.values.score_seuils).toEqual({ A: 70, B: 40 });
    expect(p.values.score_poids.point_de_vente).toBe(20);
    expect(p.hypothese.prix_pro_ht).toBe(true);
    expect(p.hypothese.canettes_par_carton).toBe(false);
    expect(p.source).toBe("defauts");
  });

  it("une valeur de la base remplace le défaut", () => {
    const p = parseParams([{ cle: "minimum_commande_cartons", valeur: "4", hypothese: false }]);
    expect(p.values.minimum_commande_cartons).toBe(4);
    expect(p.hypothese.minimum_commande_cartons).toBe(false);
    expect(p.source).toBe("base");
  });

  it("valeur illisible : défaut gardé et signalé", () => {
    const p = parseParams([
      { cle: "delai_livraison_jours", valeur: "trois", hypothese: true },
      { cle: "score_poids", valeur: "{pas du json", hypothese: true },
    ]);
    expect(p.values.delai_livraison_jours).toBe(3);
    expect(p.values.score_poids.recommande).toBe(5);
    expect(p.invalid.sort()).toEqual(["delai_livraison_jours", "score_poids"]);
  });

  it("hypothese reçue en 0/1 (JSON ClickHouse) ou booléen", () => {
    const p = parseParams([{ cle: "prix_pro_ht", valeur: "1.2", hypothese: 0 }]);
    expect(p.hypothese.prix_pro_ht).toBe(false);
    expect(p.values.prix_pro_ht).toBe(1.2);
  });
});

describe("getParams", () => {
  beforeEach(() => clearParamsCache());

  it("sans base : défauts, aucune requête", async () => {
    const p = await getParams(null);
    expect(p.source).toBe("defauts");
  });

  it("lit parametres FINAL et met en cache 60 s", async () => {
    const client = new FakeClient();
    client.onQuery = () => [{ cle: "prix_pro_ht", valeur: "1.50", hypothese: true }];
    let now = 1_000_000;
    const a = await getParams(client, () => now);
    now += 59_000;
    await getParams(client, () => now);
    expect(client.queries).toHaveLength(1);
    expect(client.queries[0].query).toMatch(/parametres FINAL/);
    expect(a.values.prix_pro_ht).toBe(1.5);
    now += 2_000;
    await getParams(client, () => now);
    expect(client.queries).toHaveLength(2);
  });
});
