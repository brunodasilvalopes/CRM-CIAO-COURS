import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { AccessDenied, DbMissing, EmptyState, HypotheseBadge, fmtDateTime } from "@/components/crm";
import { Input } from "@/components/ui/input";
import { paramsHistory } from "@/lib/data/read";
import { getParams } from "@/lib/params";
import { PARAM_DEFAULTS, type ParamKey } from "@/lib/params-defaults";
import { pageContext } from "@/lib/page";
import { saveParamsAction } from "../actions";

export const metadata: Metadata = { title: "Paramètres — Ciao Pro" };

const LABELS: Record<ParamKey, string> = {
  prix_pro_ht: "Prix pro par canette (€ HT)",
  canettes_par_carton: "Canettes par carton",
  minimum_commande_cartons: "Minimum de commande (cartons)",
  delai_livraison_jours: "Délai de livraison (jours)",
  securite_jours: "Marge de sécurité (jours)",
  couverture_cible_jours: "Couverture visée par commande (jours)",
  suivi_sans_releve_jours: "Appel de suivi sans relevé après (jours)",
  seuil_a_risque_jours: "À risque sans commande depuis (jours)",
  budget_ia_jour_usd: "Budget IA par jour ($)",
  budget_ia_run_usd: "Budget IA par exécution ($)",
  score_poids: "Poids du score (JSON)",
  score_seuils: "Seuils des classes A/B (JSON)",
  prospection_max_jour: "Prospection : emails maximum par jour",
  prospection_relance_jours: "Prospection : relance après (jours)",
  prospection_appel_jours: "Prospection : appel après (jours)",
  prospection_chaines_centralisees: "Prospection : chaînes à achats centralisés (JSON)",
};

export default async function ParametresPage() {
  const ctx = await pageContext("/parametres");
  if (!ctx.allowed) return <AccessDenied />;
  const canEdit = ctx.can("parametres:modifier");
  const [params, history] = await Promise.all([getParams(ctx.client), ctx.client ? paramsHistory(ctx.client) : Promise.resolve([])]);
  const keys = Object.keys(PARAM_DEFAULTS) as ParamKey[];
  const raw = (k: ParamKey) => (typeof params.values[k] === "object" ? JSON.stringify(params.values[k]) : String(params.values[k]));

  return (
    <div className="flex flex-col gap-6">
      <h1>Paramètres</h1>
      {!ctx.client ? <DbMissing /> : null}
      {params.invalid.length ? (
        <p role="alert" className="text-sm text-destructive">
          Valeurs illisibles en base (défaut utilisé) : {params.invalid.join(", ")}.
        </p>
      ) : null}
      {!canEdit ? <p className="text-sm text-muted-foreground">Lecture seule : seul un admin peut modifier les paramètres.</p> : null}

      <ActionForm action={saveParamsAction} submitLabel="Sauvegarder" disabled={!canEdit || !ctx.client} resetOnSuccess={false}>
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Paramètre</th>
                <th className="px-3 py-2">Valeur</th>
                <th className="px-3 py-2">Hypothèse</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k} className="border-t">
                  <td className="px-3 py-2">
                    <label htmlFor={`p-${k}`}>{LABELS[k]}</label>
                    <HypotheseBadge show={params.hypothese[k]} />
                    <div className="text-xs text-muted-foreground">{k}</div>
                  </td>
                  <td className="px-3 py-2">
                    <Input id={`p-${k}`} name={k} defaultValue={raw(k)} className={typeof params.values[k] === "object" ? "font-mono text-xs" : "max-w-32"} />
                  </td>
                  <td className="px-3 py-2">
                    <input type="checkbox" name={`hypothese_${k}`} defaultChecked={params.hypothese[k]} aria-label={`Hypothèse : ${LABELS[k]}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ActionForm>

      <p className="text-sm text-muted-foreground">
        Import de leads CSV : <code className="rounded bg-muted px-1">pnpm db:import data/CiaoEnergy-leads.csv</code> (rapport dans
        <code className="mx-1 rounded bg-muted px-1">data/import-report.md</code>).
      </p>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Historique des versions</h2>
        {history.length === 0 ? (
          <EmptyState title="Aucune version enregistrée.">{ctx.client ? "Lancez pnpm db:migrate pour créer les valeurs par défaut." : "Base non configurée."}</EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Paramètre</th>
                  <th className="px-3 py-2">Valeur</th>
                  <th className="px-3 py-2">Par</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={`${h.cle}-${h.version}`} className="border-t">
                    <td className="px-3 py-2 tabular-nums">{fmtDateTime(h.updated_at)}</td>
                    <td className="px-3 py-2">
                      {h.cle}
                      <HypotheseBadge show={h.hypothese} />
                    </td>
                    <td className="max-w-xs truncate px-3 py-2 font-mono text-xs">{h.valeur}</td>
                    <td className="px-3 py-2 text-muted-foreground">{h.modifie_par}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
