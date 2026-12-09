import { describe, expect, it } from "vitest";
import { ALLOWED_OBJECTS, describeSchema, guardSql, runReadonlySql, SQL_ROW_LIMIT } from "@/lib/agents/tools";
import { TABLES } from "@/lib/clickhouse";
import { FakeClient } from "./helpers/fake-client";

const refused = (sql: string) => {
  const g = guardSql(sql);
  expect(g.ok, `devrait être refusé : ${sql}`).toBe(false);
  return g.ok ? "" : g.raison;
};

const accepted = (sql: string) => {
  const g = guardSql(sql);
  if (!g.ok) throw new Error(`refusé à tort (${g.raison}) : ${sql}`);
  return g;
};

describe("guardSql — refus", () => {
  it.each([
    "INSERT INTO ciao_pro.commandes VALUES (1)",
    "ALTER TABLE ciao_pro.comptes DELETE WHERE 1",
    "ALTER TABLE ciao_pro.comptes UPDATE nom = 'x' WHERE 1",
    "DROP TABLE ciao_pro.comptes",
    "TRUNCATE TABLE ciao_pro.releves",
    "CREATE TABLE x (a UInt8) ENGINE = Memory",
    "DELETE FROM ciao_pro.commandes WHERE 1",
    "OPTIMIZE TABLE ciao_pro.comptes FINAL",
    "GRANT SELECT ON ciao_pro.contacts TO analyste",
    "SYSTEM DROP DNS CACHE",
    "SHOW TABLES",
    "DESCRIBE ciao_pro.contacts",
  ])("refuse ce qui n'est pas une lecture : %s", (sql) => {
    expect(refused(sql)).toMatch(/SELECT|WITH|interdit/i);
  });

  it("refuse plusieurs instructions, même la seconde cachée après un SELECT valide", () => {
    expect(refused("SELECT 1 FROM v_comptes; DROP TABLE ciao_pro.comptes")).toMatch(/une seule instruction/i);
    expect(refused("SELECT * FROM v_comptes;SELECT * FROM v_rythme")).toMatch(/une seule instruction/i);
  });

  it("accepte un seul point-virgule final", () => {
    expect(accepted("SELECT nom FROM v_comptes;").sql).not.toContain(";");
  });

  it("refuse un mot-clé d'écriture placé après un SELECT", () => {
    refused("SELECT * FROM v_comptes INTO OUTFILE '/tmp/x'");
    refused("SELECT * FROM v_comptes SETTINGS readonly = 0");
    refused("SELECT * FROM v_comptes FORMAT CSV");
  });

  it("refuse une table hors liste blanche, y compris en sous-requête, jointure, IN ou liste à virgules", () => {
    expect(refused("SELECT * FROM ciao_pro.contacts")).toMatch(/contacts/);
    expect(refused("SELECT * FROM contacts")).toMatch(/contacts/);
    expect(refused("SELECT nom FROM v_comptes WHERE id IN (SELECT compte_id FROM ciao_pro.contacts FINAL)")).toMatch(/contacts/);
    expect(refused("SELECT * FROM v_comptes AS c JOIN ciao_pro.contacts AS k ON k.compte_id = c.id")).toMatch(/contacts/);
    expect(refused("SELECT * FROM v_comptes LEFT JOIN comptes ON comptes.id = v_comptes.id")).toMatch(/comptes/);
    expect(refused("SELECT * FROM v_comptes c, contacts k")).toMatch(/contacts/);
    expect(refused("SELECT * FROM v_comptes WHERE id IN ciao_pro.contacts")).toMatch(/contacts/);
    expect(refused("SELECT * FROM system.tables")).toMatch(/system/i);
    expect(refused("SELECT * FROM autre_base.v_comptes")).toMatch(/autre_base/);
  });

  it("refuse les fonctions de table (url, remote, file, numbers…)", () => {
    refused("SELECT * FROM url('http://exemple.invalid/x', CSV)");
    refused("SELECT * FROM remote('h', ciao_pro.contacts)");
    refused("SELECT * FROM numbers(10)");
  });

  it("exige FINAL sur les tables versionnées lues directement", () => {
    expect(refused("SELECT sum(montant_ht) FROM ciao_pro.commandes")).toMatch(/FINAL/);
    expect(refused("SELECT * FROM agent_actions WHERE statut = 'proposee'")).toMatch(/FINAL/);
    accepted("SELECT sum(montant_ht) FROM ciao_pro.commandes FINAL WHERE is_deleted = 0");
    accepted("SELECT sum(c.montant_ht) FROM commandes AS c FINAL");
    accepted("SELECT count() FROM releves");
  });

  it("refuse les commentaires, les chaînes non fermées et le vide", () => {
    refused("SELECT 1 FROM v_comptes -- ; DROP");
    refused("SELECT 1 FROM v_comptes /* x */");
    refused("SELECT 'abc FROM v_comptes");
    refused("   ");
  });
});

describe("guardSql — acceptations et LIMIT", () => {
  it("ajoute LIMIT 200 s'il n'y a pas de LIMIT au niveau principal", () => {
    const g = accepted("SELECT nom, score FROM ciao_pro.v_comptes ORDER BY score DESC");
    expect(g.sql).toMatch(/LIMIT 200$/);
    expect(SQL_ROW_LIMIT).toBe(200);
  });

  it("garde un LIMIT existant (sans en ajouter un second)", () => {
    const g = accepted("SELECT nom FROM v_comptes ORDER BY score DESC LIMIT 10");
    expect(g.sql).toBe("SELECT nom FROM v_comptes ORDER BY score DESC LIMIT 10");
  });

  it("un LIMIT dans une sous-requête ne compte pas : LIMIT 200 est ajouté au niveau principal", () => {
    const g = accepted("SELECT * FROM (SELECT nom FROM v_comptes LIMIT 5)");
    expect(g.sql).toMatch(/\) LIMIT 200$|\)\nLIMIT 200$/);
  });

  it("accepte WITH (CTE), les jointures entre objets autorisés et les mots-clés dans les chaînes", () => {
    const g = accepted(`WITH derniere AS (SELECT compte_id, max(commande_at) AS d FROM commandes FINAL WHERE is_deleted = 0 GROUP BY compte_id)
      SELECT c.nom, derniere.d FROM v_comptes AS c INNER JOIN derniere ON derniere.compte_id = c.id WHERE c.statut = 'a_risque'`);
    expect(g.tables.sort()).toEqual(["commandes", "v_comptes"]);
    accepted("SELECT count() FROM agent_actions FINAL WHERE type = 'delete' AND payload LIKE '%drop table%'");
    accepted("SELECT * FROM v_kpi_semaine");
    accepted("select nom from `ciao_pro`.`v_relances`");
  });

  it("la liste blanche est exactement celle du CLAUDE.md", () => {
    expect([...ALLOWED_OBJECTS].sort()).toEqual(
      ["v_comptes", "v_rythme", "v_relances", "v_kpi_semaine", "commandes", "releves", "activites", "agent_actions", "parametres", "leads_entrants"].sort(),
    );
  });
});

describe("describeSchema", () => {
  it("décrit les 10 objets autorisés et seulement eux, sans colonne personnelle", () => {
    const s = describeSchema();
    expect(s.map((o) => o.nom).sort()).toEqual([...ALLOWED_OBJECTS].sort());
    const leads = s.find((o) => o.nom === "leads_entrants")!;
    const cols = leads.colonnes.map((c) => c.nom);
    expect(cols).not.toContain("expediteur_email");
    expect(cols).not.toContain("contenu");
  });

  it("les colonnes des tables existent dans le DDL", () => {
    for (const o of describeSchema()) {
      if (o.nom.startsWith("v_")) continue;
      const ddl = TABLES[o.nom as keyof typeof TABLES].columns;
      for (const c of o.colonnes) expect(ddl, `${o.nom}.${c.nom}`).toContain(c.nom);
    }
  });
});

describe("runReadonlySql", () => {
  it("n'envoie rien à la base si la garde refuse", async () => {
    const client = new FakeClient();
    const r = await runReadonlySql(client, "DROP TABLE ciao_pro.comptes");
    expect(r.ok).toBe(false);
    expect(client.queries).toHaveLength(0);
  });

  it("exécute la requête gardée (avec LIMIT 200) et renvoie colonnes + lignes", async () => {
    const client = new FakeClient();
    client.onQuery = () => [
      { nom: "Salle A", score: 80 },
      { nom: "Salle B", score: 55 },
    ];
    const r = await runReadonlySql(client, "SELECT nom, score FROM v_comptes");
    expect(client.queries[0].query).toMatch(/LIMIT 200$/);
    expect(r).toMatchObject({ ok: true, colonnes: ["nom", "score"], lignes: [["Salle A", 80], ["Salle B", 55]] });
  });

  it("ne garde jamais plus de 200 lignes même si la base en renvoie plus", async () => {
    const client = new FakeClient();
    client.onQuery = () => Array.from({ length: 250 }, (_, i) => ({ i }));
    const r = await runReadonlySql(client, "SELECT * FROM v_comptes LIMIT 1000");
    expect(r.ok && r.lignes.length).toBe(200);
    expect(r.ok && r.tronque).toBe(true);
  });

  it("coupe après le délai (10 s par défaut) avec une erreur claire", async () => {
    const client = new FakeClient();
    client.query = () => new Promise(() => {});
    const r = await runReadonlySql(client, "SELECT * FROM v_comptes", { timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.raison).toMatch(/délai/i);
  });

  it("une erreur ClickHouse revient en texte, sans exception", async () => {
    const client = new FakeClient();
    client.query = async () => {
      throw new Error("Code: 47. Unknown identifier");
    };
    const r = await runReadonlySql(client, "SELECT x FROM v_comptes");
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.raison).toMatch(/Unknown identifier/);
  });
});
