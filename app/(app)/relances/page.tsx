import type { Metadata } from "next";
import Link from "next/link";
import { AccessDenied, DbMissing, EmptyState, HypotheseBadge, StatusBadge, StockGauge, fmtDay } from "@/components/crm";
import { listRelances } from "@/lib/data/read";
import { getParams } from "@/lib/params";
import { pageContext } from "@/lib/page";

export const metadata: Metadata = { title: "Relances — Ciao Pro" };

const ACTION = { email_relance: "Relance stock", appel_suivi: "Appel de suivi", alerte: "Alerte relevés" } as const;

/**
 * Comptes clients triés par jours de stock, avec quantité suggérée (calculée en code).
 * Les relances rédigées par l'agent ops (cron 8 h) se valident dans /aujourdhui (lien en tête de page).
 */
export default async function RelancesPage() {
  const ctx = await pageContext("/relances");
  if (!ctx.allowed) return <AccessDenied />;
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Relances</h1>
        <DbMissing />
      </div>
    );
  }
  const [items, params] = await Promise.all([listRelances(ctx.client, ctx.now), getParams(ctx.client)]);
  const seuil = params.values.delai_livraison_jours + params.values.securite_jours;
  const aFaire = items.filter((i) => i.plan.action).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Relances</h1>
        <span className="text-sm text-muted-foreground">
          {aFaire} action(s) aujourd&apos;hui · {items.length} client(s) ·{" "}
          <Link href="/aujourdhui" className="underline">
            valider les relances rédigées
          </Link>
        </span>
      </div>
      {items.length === 0 ? (
        <EmptyState title="Aucun client pour l'instant.">Enregistrez une première commande depuis la fiche d&apos;un compte.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Compte</th>
                <th className="px-3 py-2">Jours de stock</th>
                <th className="px-3 py-2">Relance le</th>
                <th className="px-3 py-2">
                  Quantité suggérée
                  <HypotheseBadge show={params.hypothese.couverture_cible_jours || params.hypothese.minimum_commande_cartons} />
                </th>
                <th className="px-3 py-2">À faire</th>
                <th className="px-3 py-2">Pourquoi</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ compte, plan }) => (
                <tr key={compte.id} className={plan.exclu ? "border-t text-muted-foreground" : "border-t"}>
                  <td className="px-3 py-2">
                    <Link href={`/comptes/${compte.id}`} className="font-medium hover:underline">
                      {compte.nom}
                    </Link>
                    <div className="mt-0.5">
                      <StatusBadge statut={compte.statut} />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <StockGauge jours={plan.jours_de_stock} seuil={seuil} />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{fmtDay(plan.date_relance)}</td>
                  <td className="px-3 py-2 tabular-nums">{plan.exclu ? "—" : `${plan.quantite} cartons`}</td>
                  <td className="px-3 py-2">{plan.action ? <strong>{ACTION[plan.action]}</strong> : plan.exclu ? "Exclu" : "—"}</td>
                  <td className="px-3 py-2 text-xs">{plan.raison}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
