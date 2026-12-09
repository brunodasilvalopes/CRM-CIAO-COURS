/**
 * Égalité code ↔ vue v_rythme sur la démo (`pnpm db:seed`). Ne tourne qu'avec une vraie base
 * (CLICKHOUSE_URL dans l'environnement ou .env.local) : prérequis P2.
 * Les comptes en alerte (2 relevés incohérents le même jour) sont exclus : le code refuse de calculer, la vue calcule.
 */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getClient } from "@/lib/clickhouse";
import { compact, mapCommande, mapReleve, str } from "@/lib/data/rows";
import { getParams } from "@/lib/params";
import { run } from "@/lib/queries";
import { toDate } from "@/lib/rules/dates";
import { computeRythme } from "@/lib/rules/stock";

if (!process.env.CLICKHOUSE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
const hasDb = !!process.env.CLICKHOUSE_URL;

describe("v_rythme = lib/rules/stock.ts", () => {
  it.skipIf(!hasDb)("mêmes jours, rythme, jours de stock et date de relance pour chaque compte (alertes exclues)", async () => {
    const client = getClient()!;
    try {
      const params = (await getParams(client)).values;
      const view = await run(client, "rythme_comptes");
      const commandes = compact((await run(client, "toutes_commandes")).map(mapCommande));
      const releves = compact((await run(client, "tous_releves")).map(mapReleve));
      expect(view.length).toBeGreaterThan(0);
      let compared = 0;
      for (const v of view) {
        const id = str(v.compte_id);
        const livraisons = commandes.filter((c) => c.compte_id === id && c.livree_at).map((c) => c.livree_at!.getTime());
        const r = computeRythme(
          releves.filter((x) => x.compte_id === id),
          livraisons.length ? new Date(Math.max(...livraisons)) : null,
          params,
        );
        if (r.kind === "alerte") continue;
        if (r.kind !== "ok") {
          expect(v.jours_de_stock, id).toBeNull();
          continue;
        }
        compared++;
        expect(Number(v.jours_entre), id).toBe(r.jours_entre);
        expect(Number(v.canettes_par_jour), id).toBeCloseTo(r.canettes_par_jour, 9);
        if (r.jours_de_stock === null) expect(v.jours_de_stock, id).toBeNull();
        else expect(Number(v.jours_de_stock), id).toBeCloseTo(r.jours_de_stock, 9);
        expect(v.date_relance === null ? null : str(v.date_relance).slice(0, 10), id).toBe(r.date_relance);
        expect(toDate(v.dernier_releve_at)?.getTime(), id).toBe(r.dernier_releve_at.getTime());
      }
      expect(compared).toBeGreaterThan(5);
    } finally {
      await client.close();
    }
  });
});
