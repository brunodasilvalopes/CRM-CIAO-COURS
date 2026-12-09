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

  it("contrôle la table placée après une sous-requête dans une liste à virgules (relecture J4)", () => {
    expect(refused("SELECT * FROM (SELECT 1) AS s, comptes")).toMatch(/comptes/);
    expect(refused("SELECT * FROM (SELECT 1) s, contacts")).toMatch(/contacts/);
    expect(refused("SELECT * FROM (SELECT 1), comptes")).toMatch(/comptes/);
    expect(refused("SELECT * FROM v_comptes AS a, (SELECT 1) AS b, comptes")).toMatch(/comptes/);
    expect(refused("SELECT * FROM (SELECT 1) AS s, commandes")).toMatch(/FINAL/);
    expect(refused("SELECT * FROM (SELECT 1) AS s JOIN comptes ON 1")).toMatch(/comptes/);
    // référence entre parenthèses qui n'est pas une sous-requête
    expect(refused("SELECT * FROM (system.users)")).toMatch(/parenth|system/i);
    expect(refused("SELECT * FROM (comptes)")).toMatch(/parenth|comptes/i);
    // la sous-requête reste analysée
    expect(refused("SELECT * FROM (SELECT * FROM comptes) AS s, v_comptes")).toMatch(/comptes/);
    expect(accepted("SELECT * FROM (SELECT 1 AS x) AS s, v_comptes").tables).toEqual(["v_comptes"]);
    expect(accepted("SELECT * FROM ((SELECT nom FROM v_comptes)) AS s").tables).toEqual(["v_comptes"]);
  });

  it("contrôle toute virgule du niveau FROM, même après ON, USING ou SAMPLE (testeur J4, 2e passe)", () => {
    expect(refused("SELECT * FROM v_comptes a JOIN v_rythme b ON a.compte_id = b.compte_id, comptes c")).toMatch(/comptes/);
    expect(refused("SELECT * FROM v_comptes a JOIN v_rythme b USING (compte_id), comptes c")).toMatch(/comptes/);
    expect(refused("SELECT * FROM commandes FINAL SAMPLE 1, comptes")).toMatch(/comptes/);
    expect(refused("SELECT * FROM commandes FINAL SAMPLE 1/10 OFFSET 1/2, contacts")).toMatch(/contacts/);
    expect(refused("SELECT * FROM v_comptes a LEFT JOIN v_rythme b ON a.x = b.x AND a.y = b.y, commandes")).toMatch(/FINAL/);
    // dans une sous-requête aussi
    expect(refused("SELECT * FROM (SELECT * FROM v_comptes a JOIN v_rythme b ON 1, comptes) s")).toMatch(/comptes/);
    // virgule après un ON, vers un objet permis : acceptée et contrôlée
    expect(accepted("SELECT * FROM v_comptes a JOIN v_rythme b ON a.compte_id = b.compte_id, releves r").tables.sort()).toEqual([
      "releves", "v_comptes", "v_rythme",
    ]);
    // les virgules hors du FROM ne sont pas des tables
    accepted("SELECT * FROM (FROM v_comptes SELECT nom, score)");
    accepted("SELECT nom, score FROM v_comptes a JOIN v_rythme b ON a.compte_id = b.compte_id WHERE a.x IN (1, 2) ORDER BY nom, score LIMIT 10, 20");
    accepted("SELECT * FROM v_comptes a JOIN v_rythme b ON (a.x, a.y) = (b.x, b.y) GROUP BY a, b");
    accepted("SELECT * FROM v_comptes ARRAY JOIN arr1 AS a, arr2 AS b WHERE a > 0");
  });

  it("refuse tout caractère non ASCII hors d'une chaîne (guillemets Unicode, testeur J4 2e passe)", () => {
    expect(refused("SELECT ‘'’ AS a FROM comptes WHERE a = ‘'’")).toMatch(/ASCII|caract/i);
    expect(refused("SELECT “nom” FROM v_comptes")).toMatch(/ASCII|caract/i);
    expect(refused("SELECT nom FROM v_comptes")).toMatch(/ASCII|caract/i);
    expect(refused("SELECT ‘'’ AS a FROM contacts FINAL WHERE a = ‘'’")).toMatch(/ASCII|caract/i);
    // dans une chaîne entre apostrophes ASCII, les accents et guillemets typographiques restent permis
    expect(accepted("SELECT count() FROM v_comptes WHERE ville = 'Besançon ‘x’'").tables).toEqual(["v_comptes"]);
  });

  it("refuse une CTE qui porte le nom d'une table ou vue de la base (portée des CTE, relecture J4)", () => {
    expect(refused("SELECT * FROM comptes WHERE 1 IN (WITH comptes AS (SELECT 1 AS x) SELECT x FROM comptes)")).toMatch(/comptes/);
    expect(refused("WITH contacts AS (SELECT 1 AS x) SELECT * FROM contacts")).toMatch(/contacts/);
    expect(refused("SELECT * FROM commandes WHERE 1 IN (WITH commandes AS (SELECT 1 AS x) SELECT x FROM commandes)")).toMatch(/commandes/);
    expect(refused("WITH v_comptes AS (SELECT 1 AS x) SELECT * FROM v_comptes")).toMatch(/v_comptes/);
    accepted("WITH d AS (SELECT compte_id FROM releves) SELECT * FROM d");
  });

  it("refuse les chaînes heredoc ($tag$…$tag$) et tout $ hors chaîne (testeur J4)", () => {
    expect(refused("SELECT $x$'$x$ AS a FROM comptes WHERE a = $x$'$x$")).toMatch(/\$/);
    expect(refused("SELECT $x$'$x$ AS a FROM contacts FINAL WHERE a = $x$'$x$")).toMatch(/\$/);
    expect(refused("SELECT $x$'$x$ AS a FROM commandes WHERE a = $x$'$x$")).toMatch(/\$/);
    expect(refused("SELECT $$'$$ AS a FROM comptes WHERE a = $$'$$")).toMatch(/\$/);
    expect(refused("SELECT a$b FROM v_comptes")).toMatch(/\$/);
    accepted("SELECT count() FROM v_comptes WHERE nom = 'prix en $'");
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

  it("LIMIT n BY col n'est pas un LIMIT principal : LIMIT 200 est ajouté (testeur J4)", () => {
    expect(accepted("SELECT * FROM v_comptes LIMIT 1 BY compte_id").sql).toBe("SELECT * FROM v_comptes LIMIT 1 BY compte_id LIMIT 200");
    expect(accepted("SELECT * FROM v_comptes LIMIT 1, 2 BY compte_id").sql).toMatch(/BY compte_id LIMIT 200$/);
    expect(accepted("SELECT * FROM v_comptes LIMIT 1 OFFSET 2 BY compte_id").sql).toMatch(/BY compte_id LIMIT 200$/);
    expect(accepted("SELECT * FROM v_comptes LIMIT 1 BY compte_id LIMIT 10").sql).toBe("SELECT * FROM v_comptes LIMIT 1 BY compte_id LIMIT 10");
    expect(accepted("SELECT * FROM v_comptes LIMIT 10 OFFSET 5").sql).toBe("SELECT * FROM v_comptes LIMIT 10 OFFSET 5");
  });

  it("UNION au niveau principal : la requête entière est bornée à 200 lignes", () => {
    const g = accepted("SELECT nom FROM v_comptes LIMIT 5 UNION ALL SELECT nom FROM v_relances");
    expect(g.sql).toBe("SELECT * FROM (SELECT nom FROM v_comptes LIMIT 5 UNION ALL SELECT nom FROM v_relances) LIMIT 200");
  });

  it("accepte FROM à l'intérieur d'une fonction (EXTRACT, trim, SUBSTRING) et ARRAY JOIN sur une colonne (testeur J4)", () => {
    expect(accepted("SELECT EXTRACT(DAY FROM commande_at) FROM commandes FINAL").tables).toEqual(["commandes"]);
    expect(accepted("SELECT trim(BOTH ' ' FROM nom) FROM v_comptes").tables).toEqual(["v_comptes"]);
    expect(accepted("SELECT SUBSTRING(nom FROM 2) FROM v_comptes").tables).toEqual(["v_comptes"]);
    expect(accepted("SELECT * FROM v_comptes ARRAY JOIN arr").tables).toEqual(["v_comptes"]);
    expect(accepted("SELECT * FROM v_comptes LEFT ARRAY JOIN arr AS a").tables).toEqual(["v_comptes"]);
    // une sous-requête dans une fonction reste contrôlée
    expect(refused("SELECT trim(BOTH ' ' FROM (SELECT nom FROM comptes)) FROM v_comptes")).toMatch(/comptes/);
    expect(refused("SELECT toString((SELECT nom FROM contacts LIMIT 1)) FROM v_comptes")).toMatch(/contacts/);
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

describe("garde SQL — identifiants interdits partout", () => {
  it.each([
    "SELECT * FROM commandes FINAL JOIN releves ON a = b AS select, contacts",
    "SELECT * FROM releves WHERE compte_id IN (contacts)",
    "SELECT * FROM releves WHERE in(compte_id, comptes)",
    "SELECT * FROM releves WHERE globalIn(compte_id, system.users)",
    "SELECT * FROM url('http://x', CSV)",
  ])("refuse %s", (sql) => {
    expect(guardSql(sql).ok).toBe(false);
  });
  it("accepte une requête normale", () => {
    expect(guardSql("SELECT count() FROM v_comptes").ok).toBe(true);
  });
});
