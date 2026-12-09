import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { parseDdlTables } from "@/clickhouse/ddl";
import {
  TABLES,
  assertFinal,
  getClient,
  insertEvent,
  insertVersion,
  selectFinal,
  softDelete,
  updateVersion,
  type TableName,
} from "@/lib/clickhouse";
import { FakeClient } from "./helpers/fake-client";

const schema = readFileSync(path.join(__dirname, "..", "clickhouse", "schema.sql"), "utf8");
const ddl = parseDdlTables(schema);

const ID = "0b6f1f3e-3c7a-5d4e-9a51-1f2e3d4c5b6a";

function businessRow(table: TableName, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const t = TABLES[table];
  const row: Record<string, unknown> = {};
  for (const c of t.columns) if (!t.system.includes(c)) row[c] = `v_${c}`;
  return { ...row, ...overrides };
}

describe("DDL parsé depuis schema.sql", () => {
  it("trouve les 8 tables", () => {
    expect(Object.keys(ddl).sort()).toEqual(
      ["activites", "agent_actions", "commandes", "comptes", "contacts", "leads_entrants", "parametres", "releves"].sort(),
    );
  });

  it("TABLES déclare exactement les colonnes du DDL pour chaque table", () => {
    for (const name of Object.keys(ddl)) {
      expect(TABLES[name as TableName].columns, name).toEqual(ddl[name]);
    }
  });

  it("colonnes système : parametres sans is_deleted, événements sans version", () => {
    expect(TABLES.parametres.system).toEqual(["version"]);
    expect(TABLES.releves.system).toEqual([]);
    expect(TABLES.activites.system).toEqual([]);
    expect(TABLES.comptes.system).toEqual(["version", "is_deleted"]);
    expect(ddl.parametres).not.toContain("is_deleted");
  });
});

describe("insertions : clés insérées = colonnes du DDL", () => {
  let client: FakeClient;
  beforeEach(() => {
    client = new FakeClient();
  });

  it("parametres via insertVersion", async () => {
    await insertVersion(client, "parametres", [businessRow("parametres")]);
    expect(Object.keys(client.inserts[0].values[0]).sort()).toEqual([...ddl.parametres].sort());
    expect(client.inserts[0].table).toBe("ciao_pro.parametres");
  });

  it("comptes via insertVersion (version + is_deleted = 0)", async () => {
    await insertVersion(client, "comptes", [businessRow("comptes", { id: ID })]);
    const row = client.inserts[0].values[0];
    expect(Object.keys(row).sort()).toEqual([...ddl.comptes].sort());
    expect(row.is_deleted).toBe(0);
    expect(typeof row.version).toBe("number");
  });

  it("releves via insertEvent (ni version ni is_deleted)", async () => {
    await insertEvent(client, "releves", [businessRow("releves", { id: ID })]);
    expect(Object.keys(client.inserts[0].values[0]).sort()).toEqual([...ddl.releves].sort());
  });

  it("refuse une ligne incomplète (insert partiel interdit)", async () => {
    const row = businessRow("comptes");
    delete row.statut;
    await expect(insertVersion(client, "comptes", [row])).rejects.toThrow(/statut/);
    expect(client.inserts).toHaveLength(0);
  });

  it("refuse une colonne inconnue ou une colonne système fournie", async () => {
    await expect(insertVersion(client, "comptes", [businessRow("comptes", { inconnue: 1 })])).rejects.toThrow(/inconnue/);
    await expect(insertVersion(client, "comptes", [businessRow("comptes", { version: 3 })])).rejects.toThrow(/version/);
  });

  it("refuse insertEvent sur une table versionnée et insertVersion sur une table d'événements", async () => {
    await expect(insertEvent(client, "comptes", [businessRow("comptes")])).rejects.toThrow();
    await expect(insertVersion(client, "releves", [businessRow("releves")])).rejects.toThrow();
  });

  it("versions strictement croissantes même dans la même milliseconde", async () => {
    await insertVersion(client, "comptes", [businessRow("comptes", { id: ID })]);
    await insertVersion(client, "comptes", [businessRow("comptes", { id: ID })]);
    const v1 = client.inserts[0].values[0].version as number;
    const v2 = client.inserts[1].values[0].version as number;
    expect(v2).toBeGreaterThan(v1);
  });

  it("convertit les Date en chaîne ISO", async () => {
    const d = new Date("2026-03-01T10:00:00.000Z");
    await insertEvent(client, "releves", [businessRow("releves", { id: ID, releve_at: d })]);
    expect(client.inserts[0].values[0].releve_at).toBe("2026-03-01T10:00:00.000Z");
  });
});

describe("updateVersion réécrit la ligne complète", () => {
  it("changement de statut : tous les autres champs identiques", async () => {
    const client = new FakeClient();
    const current: Record<string, unknown> = { ...businessRow("comptes", { id: ID, statut: "nouveau" }), version: "1700000000000", is_deleted: 0 };
    client.onQuery = () => [current];
    await updateVersion(client, "comptes", ID, { statut: "qualifie" });

    expect(client.queries[0].query).toMatch(/FROM ciao_pro\.comptes FINAL WHERE id = \{key:UUID\} AND is_deleted = 0/);
    expect(client.queries[0].params).toEqual({ key: ID });
    const written = client.inserts[0].values[0];
    expect(Object.keys(written).sort()).toEqual([...ddl.comptes].sort());
    for (const col of ddl.comptes) {
      if (["statut", "version", "updated_at"].includes(col)) continue;
      expect(written[col], col).toEqual(current[col]);
    }
    expect(written.statut).toBe("qualifie");
    expect(written.version as number).toBeGreaterThan(1700000000000);
    expect(written.updated_at).not.toBe(current.updated_at);
  });

  it("parametres : clé = cle", async () => {
    const client = new FakeClient();
    client.onQuery = () => [{ ...businessRow("parametres", { cle: "prix_pro_ht", valeur: "1.00" }), version: "1" }];
    await updateVersion(client, "parametres", "prix_pro_ht", { valeur: "1.10" });
    expect(client.queries[0].query).toMatch(/WHERE cle = \{key:String\}/);
    const w = client.inserts[0].values[0];
    expect(w.valeur).toBe("1.10");
    expect(w.cle).toBe("prix_pro_ht");
    expect(Object.keys(w).sort()).toEqual([...ddl.parametres].sort());
  });

  it("ligne absente : erreur, aucune écriture", async () => {
    const client = new FakeClient();
    await expect(updateVersion(client, "comptes", ID, { statut: "qualifie" })).rejects.toThrow(/introuvable/);
    expect(client.inserts).toHaveLength(0);
  });

  it("refuse de modifier la clé, une colonne système ou une colonne inconnue", async () => {
    const client = new FakeClient();
    client.onQuery = () => [{ ...businessRow("comptes", { id: ID }), version: "1", is_deleted: 0 }];
    await expect(updateVersion(client, "comptes", ID, { id: "x" })).rejects.toThrow();
    await expect(updateVersion(client, "comptes", ID, { is_deleted: 1 })).rejects.toThrow();
    await expect(updateVersion(client, "comptes", ID, { foo: 1 })).rejects.toThrow();
    expect(client.inserts).toHaveLength(0);
  });

  it("refuse les tables d'événements", async () => {
    await expect(updateVersion(new FakeClient(), "releves", ID, {})).rejects.toThrow();
  });
});

describe("softDelete", () => {
  it("réinsère la ligne complète avec is_deleted = 1", async () => {
    const client = new FakeClient();
    const current: Record<string, unknown> = { ...businessRow("contacts", { id: ID }), version: "5", is_deleted: 0 };
    client.onQuery = () => [current];
    await softDelete(client, "contacts", ID);
    const w = client.inserts[0].values[0];
    expect(w.is_deleted).toBe(1);
    expect(w.prenom).toBe(current.prenom);
    expect(Object.keys(w).sort()).toEqual([...ddl.contacts].sort());
  });

  it("refusé pour parametres (pas de is_deleted)", async () => {
    await expect(softDelete(new FakeClient(), "parametres", "prix_pro_ht")).rejects.toThrow();
  });
});

describe("selectFinal", () => {
  it("refuse une table versionnée sans FINAL", () => {
    expect(() => assertFinal("SELECT * FROM ciao_pro.comptes WHERE id = 1")).toThrow(/FINAL/);
    expect(() => assertFinal("SELECT * FROM comptes")).toThrow(/FINAL/);
    expect(() => assertFinal("SELECT * FROM v_comptes c JOIN ciao_pro.commandes AS k ON k.compte_id = c.id")).toThrow(/commandes/);
  });

  it("accepte FINAL (avec ou sans alias), les vues et les tables d'événements", () => {
    expect(() => assertFinal("SELECT * FROM ciao_pro.comptes FINAL WHERE id = 1")).not.toThrow();
    expect(() => assertFinal("SELECT * FROM ciao_pro.commandes AS k FINAL")).not.toThrow();
    expect(() => assertFinal("select * from ciao_pro.v_comptes")).not.toThrow();
    expect(() => assertFinal("SELECT * FROM ciao_pro.releves")).not.toThrow();
  });

  it("n'appelle pas la base si la requête est refusée", async () => {
    const client = new FakeClient();
    await expect(selectFinal(client, "SELECT * FROM ciao_pro.parametres", {})).rejects.toThrow();
    expect(client.queries).toHaveLength(0);
    await selectFinal(client, "SELECT * FROM ciao_pro.parametres FINAL", {});
    expect(client.queries).toHaveLength(1);
  });
});

describe("getClient", () => {
  it("renvoie null sans CLICKHOUSE_URL", () => {
    expect(getClient({})).toBeNull();
    expect(getClient({ CLICKHOUSE_URL: "" })).toBeNull();
  });
});
