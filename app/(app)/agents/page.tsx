import type { Metadata } from "next";
import { AccessDenied, DbMissing, EmptyState, HypotheseBadge, fmtDateTime } from "@/components/crm";
import { TARIFS_HYPOTHESE } from "@/lib/agents/pricing";
import { listRuns, statsByAgent } from "@/lib/data/agents";
import { pageContext } from "@/lib/page";

export const metadata: Metadata = { title: "Agents — Ciao Pro" };

const AGENT = { revenue: "Revenue", ops: "Ops", analyste: "Analyste", prospection: "Prospection" } as Record<string, string>;
const TYPE = {
  email_reponse: "Réponse à un lead",
  email_relance: "Relance stock",
  appel_suivi: "Appel de suivi",
  email_prospection: "Email de prospection",
  relance_prospection: "Relance de prospection",
  appel_prospection: "Appel de prospection",
  alerte: "Alerte",
  reponse_analyste: "Réponse analyste",
} as Record<string, string>;
const STATUT = { proposee: "Proposée", validee: "Validée", rejetee: "Rejetée", envoyee: "Envoyée", erreur: "Erreur" } as Record<string, string>;

const usd = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} $`;

/** Runs des agents (200 derniers) : agent, statut, modèle, coût, latence. */
export default async function AgentsPage() {
  const ctx = await pageContext("/agents");
  if (!ctx.allowed) return <AccessDenied />;
  const title = <h1>Agents</h1>;
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        {title}
        <DbMissing />
      </div>
    );
  }
  const runs = await listRuns(ctx.client);
  const stats = statsByAgent(runs);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {title}
        <span className="text-sm text-muted-foreground">
          {stats.map((s) => `${AGENT[s.agent] ?? s.agent} : ${s.runs} run(s), ${usd(s.cout_usd)}`).join(" · ") || "Aucun run"}
          <HypotheseBadge show={TARIFS_HYPOTHESE} />
        </span>
      </div>
      {runs.length === 0 ? (
        <EmptyState title="Aucun run d'agent pour l'instant.">
          Collez un email dans Leads, posez une question à l&apos;analyste, ou attendez le passage du cron de 8 h.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Agent</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Statut</th>
                <th className="px-3 py-2 text-right">Tokens</th>
                <th className="px-3 py-2 text-right">Coût</th>
                <th className="px-3 py-2 text-right">Latence</th>
                <th className="px-3 py-2">Modèle</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2 tabular-nums">{fmtDateTime(r.created_at)}</td>
                    <td className="px-3 py-2">{AGENT[r.agent] ?? r.agent}</td>
                    <td className="px-3 py-2">
                      {TYPE[r.type] ?? r.type}
                      {r.titre ? <div className="text-xs text-muted-foreground">{r.titre}</div> : null}
                    </td>
                    <td className="px-3 py-2">{STATUT[r.statut] ?? r.statut}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.tokens_in + r.tokens_out || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.cout_usd ? usd(r.cout_usd) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.duree_ms === null ? "—" : `${(r.duree_ms / 1000).toFixed(1)} s`}</td>
                    <td className="px-3 py-2 text-xs">{r.modele || "—"}</td>
                  </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
