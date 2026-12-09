import { describe, expect, it } from "vitest";
import { TABLES, type TableName } from "@/lib/clickhouse";
import { buildDemoData, runSeed, seedDemo, uuidv5 } from "@/scripts/seed-demo";
import { FakeClient } from "./helpers/fake-client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const today = new Date("2026-12-09T09:00:00Z");
const data = buildDemoData(today);
const DAY = 86_400_000;

describe("uuidv5", () => {
  it("vecteur RFC 4122 (espace DNS, www.example.com)", () => {
    expect(uuidv5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });
});

describe("buildDemoData", () => {
  it("30 comptes fictifs", () => {
    expect(data.comptes).toHaveLength(30);
  });

  it("ids stables d'un jour à l'autre", () => {
    const other = buildDemoData(new Date("2027-01-15T09:00:00Z"));
    for (const t of Object.keys(data) as (keyof typeof data)[]) {
      expect(other[t].map((r) => r.id), t).toEqual(data[t].map((r) => r.id));
    }
  });

  it("tous les id, *_id et parraine_par matchent la regex UUID", () => {
    let checked = 0;
    for (const rows of Object.values(data)) {
      for (const row of rows as Record<string, unknown>[]) {
        for (const [k, v] of Object.entries(row)) {
          if (k === "id" || k.endsWith("_id") || k === "parraine_par") {
            if (v === null && k !== "id") continue;
            expect(v, k).toMatch(UUID);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it("ids uniques par table et clés étrangères valides", () => {
    const compteIds = new Set(data.comptes.map((c) => c.id));
    for (const rows of Object.values(data)) {
      const ids = (rows as { id: string }[]).map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    for (const t of ["contacts", "commandes", "releves", "activites"] as const) {
      for (const r of data[t]) expect(compteIds.has(r.compte_id), t).toBe(true);
    }
  });

  it("chaque ligne a exactement les colonnes métier de sa table", () => {
    for (const [table, rows] of Object.entries(data)) {
      const t = TABLES[table as TableName];
      const cols = t.columns.filter((c) => !t.system.includes(c)).sort();
      for (const row of rows as Record<string, unknown>[]) expect(Object.keys(row).sort(), table).toEqual(cols);
    }
  });

  it("emails en example.com, aucune vraie personne", () => {
    for (const c of data.contacts) if (c.email) expect(c.email).toMatch(/@example\.com$/);
  });

  it("statuts valides selon la contrainte du DDL", () => {
    const ok = ["nouveau", "qualifie", "offre_envoyee", "premiere_commande", "recommande", "a_risque", "perdu"];
    for (const c of data.comptes) expect(ok).toContain(c.statut);
  });

  it("commandes avec livree_at renseigné (sauf la commande en cours) et dans les 3 derniers mois", () => {
    const livrees = data.commandes.filter((c) => c.livree_at !== null);
    expect(livrees.length).toBeGreaterThanOrEqual(data.commandes.length - 1);
    for (const c of data.commandes) {
      const t = (c.commande_at as Date).getTime();
      expect(t).toBeLessThanOrEqual(today.getTime());
      expect(t).toBeGreaterThan(today.getTime() - 95 * DAY);
    }
  });

  describe("chaque cas de démo est présent", () => {
    const byName = (needle: string) => data.comptes.find((c) => c.nom.includes(needle));
    const contactsOf = (id: string) => data.contacts.filter((c) => c.compte_id === id);
    const relevesOf = (id: string) => data.releves.filter((r) => r.compte_id === id);
    const commandesOf = (id: string) => data.commandes.filter((r) => r.compte_id === id);

    it("à risque : statut a_risque et dernière commande > 45 jours", () => {
      const c = data.comptes.find((x) => x.statut === "a_risque")!;
      const last = Math.max(...commandesOf(c.id).map((k) => (k.commande_at as Date).getTime()));
      expect(today.getTime() - last).toBeGreaterThan(45 * DAY);
    });

    it("rupture : dernier relevé à stock 0", () => {
      const c = byName("(rupture)")!;
      const rs = relevesOf(c.id).sort((a, b) => (b.releve_at as Date).getTime() - (a.releve_at as Date).getTime());
      expect(rs[0].stock_restant).toBe(0);
    });

    it("sans relevé : livré il y a plus de 14 jours, aucun relevé depuis", () => {
      const c = byName("(sans relevé)")!;
      const liv = Math.max(...commandesOf(c.id).map((k) => (k.livree_at as Date).getTime()));
      expect(today.getTime() - liv).toBeGreaterThan(14 * DAY);
      expect(relevesOf(c.id).filter((r) => (r.releve_at as Date).getTime() > liv)).toHaveLength(0);
    });

    it("opposé : tous les contacts en opposition", () => {
      const c = byName("(opposé)")!;
      const cs = contactsOf(c.id);
      expect(cs.length).toBeGreaterThan(0);
      expect(cs.every((x) => x.opposition === true && x.opposition_at !== null)).toBe(true);
    });

    it("perdu : raison_perte renseignée", () => {
      const c = data.comptes.find((x) => x.statut === "perdu")!;
      expect(c.raison_perte).toBeTruthy();
    });

    it("deux relevés le même jour avec stocks incohérents", () => {
      const c = byName("(relevés incohérents)")!;
      const days = relevesOf(c.id).map((r) => (r.releve_at as Date).toISOString().slice(0, 10));
      const dup = days.find((d, i) => days.indexOf(d) !== i);
      expect(dup).toBeDefined();
      const sameDay = relevesOf(c.id).filter((r) => (r.releve_at as Date).toISOString().slice(0, 10) === dup);
      expect(new Set(sameDay.map((r) => r.stock_restant)).size).toBe(2);
    });

    it("exclusions : un compte mineurs et un compte sous exclusivité", () => {
      expect(data.comptes.some((c) => c.exclusion === "mineurs" && c.mineurs === true)).toBe(true);
      expect(data.comptes.some((c) => c.exclusion === "exclusivite" && c.exclusivite)).toBe(true);
    });

    it("recommande : au moins 2 commandes", () => {
      const c = data.comptes.find((x) => x.statut === "recommande")!;
      expect(commandesOf(c.id).length).toBeGreaterThanOrEqual(2);
    });

    it("parrainage : parraine_par pointe vers un compte existant", () => {
      const c = data.comptes.find((x) => x.parraine_par !== null)!;
      expect(data.comptes.some((x) => x.id === c.parraine_par)).toBe(true);
    });
  });
});

describe("seedDemo", () => {
  it("versionnées : insertVersion ; événements : seulement les ids manquants", async () => {
    const client = new FakeClient();
    const existing = new Set(data.releves.slice(0, 5).map((r) => r.id));
    client.onQuery = (q) => {
      if (q.query.includes("ciao_pro.releves")) return [...existing].map((id) => ({ id }));
      return [];
    };
    const res = await seedDemo(client, today);
    const releves = client.inserts.find((i) => i.table === "ciao_pro.releves")!;
    expect(releves.values).toHaveLength(data.releves.length - 5);
    expect(releves.values.some((v) => existing.has(v.id as string))).toBe(false);
    const comptes = client.inserts.find((i) => i.table === "ciao_pro.comptes")!;
    expect(comptes.values).toHaveLength(30);
    expect(comptes.values[0].is_deleted).toBe(0);
    expect(res.inserted.releves).toBe(data.releves.length - 5);
  });

  it("deuxième passage : aucun événement réinséré", async () => {
    const client = new FakeClient();
    client.onQuery = (q) => {
      if (q.query.includes("ciao_pro.releves")) return data.releves.map((r) => ({ id: r.id }));
      if (q.query.includes("ciao_pro.activites")) return data.activites.map((r) => ({ id: r.id }));
      return [];
    };
    await seedDemo(client, today);
    expect(client.inserts.find((i) => i.table === "ciao_pro.releves")).toBeUndefined();
    expect(client.inserts.find((i) => i.table === "ciao_pro.activites")).toBeUndefined();
  });

  it("runSeed sans base : code 1", async () => {
    const errs: string[] = [];
    expect(await runSeed({}, { log: () => {}, error: (m) => errs.push(m) })).toBe(1);
    expect(errs.join()).toMatch(/CLICKHOUSE_URL manquant/);
  });
});
