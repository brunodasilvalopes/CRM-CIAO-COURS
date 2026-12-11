import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Bot, Code2, Sparkles, UserCheck } from "lucide-react";
import { AgentBadge } from "@/components/agent-badge";
import { AccessDenied, DbMissing, EmptyState, HypotheseBadge, fmtDateTime } from "@/components/crm";
import { AGENTS, type AgentInfo } from "@/lib/agents/catalog";
import { TARIFS_HYPOTHESE } from "@/lib/agents/pricing";
import { listRuns, loadBilan, type AgentBilan } from "@/lib/data/agents";
import { pageContext } from "@/lib/page";

export const metadata: Metadata = { title: "Agents IA — Ciao Pro" };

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

const usd = (n: number, digits = 4) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} $`;
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)} %`);

/** Règle d'or, rappelée en tête : qui fait quoi dans chaque agent. */
const REGLE = [
  { icon: Code2, titre: "Le code calcule", texte: "score, exclusions, prix, quantités, dates" },
  { icon: Sparkles, titre: "L'IA rédige", texte: "classe, extrait, écrit le message" },
  { icon: UserCheck, titre: "Un humain valide", texte: "aucun envoi sans votre clic" },
];

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <span className="font-heading text-2xl leading-none font-black italic tabular-nums">{value}</span>
      <span className="mt-1 text-[0.7rem] text-white/70">{label}</span>
    </div>
  );
}

function AgentCard({ a, index, bilan }: { a: AgentInfo; index: number; bilan: AgentBilan | undefined }) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl ring-1 ring-foreground/10">
      <div className="relative flex flex-col gap-3 p-5 text-white" style={{ backgroundColor: a.fonce }}>
        <span
          aria-hidden
          className="pointer-events-none absolute -top-3 right-3 font-heading text-[5.5rem] leading-none font-black italic opacity-25"
          style={{ color: a.clair }}
        >
          {String(index + 1).padStart(2, "0")}
        </span>
        <div className="flex items-center gap-2 text-xs font-medium tracking-wide uppercase" style={{ color: a.clair }}>
          <span className="size-2 rounded-full" style={{ backgroundColor: a.clair }} />
          {a.role} · {a.declencheur}
        </div>
        <h2 className="font-heading text-3xl leading-none font-black text-white uppercase italic">Agent {a.nom}</h2>
        <p className="max-w-md text-sm text-white/85">{a.promesse}</p>
        <div className="mt-1 grid grid-cols-4 gap-3 border-t border-white/15 pt-3">
          <Stat label="propositions" value={bilan?.actions ?? 0} />
          <Stat label="à valider" value={bilan?.enAttente ?? 0} />
          <Stat label="validées" value={pct(bilan?.tauxValidation ?? null)} />
          <Stat label="coût IA" value={usd(bilan?.cout_usd ?? 0, 2)} />
        </div>
      </div>
      <dl className="grid flex-1 gap-2 bg-card p-5 text-sm">
        <div className="grid grid-cols-[6.5rem_1fr] gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><Code2 className="size-3.5" aria-hidden />Code</dt>
          <dd>{a.code}</dd>
        </div>
        <div className="grid grid-cols-[6.5rem_1fr] gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><Sparkles className="size-3.5" aria-hidden />IA</dt>
          <dd>{a.ia}</dd>
        </div>
        <div className="grid grid-cols-[6.5rem_1fr] gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><UserCheck className="size-3.5" aria-hidden />Humain</dt>
          <dd>{a.humain}</dd>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>
            Mesuré par : <span className="font-medium text-foreground">{a.metrique}</span> · 10 cas de test, seuil 9/10
          </span>
          {bilan?.dernier ? <span>Dernier passage : {fmtDateTime(bilan.dernier)}</span> : <span>Pas encore lancé</span>}
        </div>
      </dl>
    </article>
  );
}

/** Vitrine des 4 agents (parcours, règle d'or, bilan réel) puis journal des 200 derniers runs. */
export default async function AgentsPage() {
  const ctx = await pageContext("/agents");
  if (!ctx.allowed) return <AccessDenied />;

  const header = (
    <div className="flex flex-col gap-3">
      <h1>Agents IA</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Quatre agents couvrent tout le parcours client : ils <strong className="text-foreground">trouvent</strong> les salles,{" "}
        <strong className="text-foreground">signent</strong> les leads, font <strong className="text-foreground">recommander</strong>{" "}
        les clients et aident la direction à <strong className="text-foreground">piloter</strong>.
      </p>
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Parcours client">
        {AGENTS.map((a, i) => (
          <li key={a.key} className="flex items-center gap-2">
            <AgentBadge agent={a.key} />
            <span className="text-muted-foreground">{a.role.toLowerCase()}</span>
            {i < AGENTS.length - 1 ? <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden /> : null}
          </li>
        ))}
      </ol>
      <div className="grid gap-px overflow-hidden rounded-xl bg-foreground/10 ring-1 ring-foreground/10 sm:grid-cols-3">
        {REGLE.map((r) => (
          <div key={r.titre} className="flex items-center gap-3 bg-card px-4 py-3">
            <r.icon className="size-5 shrink-0 text-brand" aria-hidden />
            <div>
              <p className="font-heading text-sm leading-tight font-black uppercase italic">{r.titre}</p>
              <p className="text-xs text-muted-foreground">{r.texte}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div className="grid gap-4 lg:grid-cols-2">
          {AGENTS.map((a, i) => <AgentCard key={a.key} a={a} index={i} bilan={undefined} />)}
        </div>
        <DbMissing />
      </div>
    );
  }

  const [runs, bilan] = await Promise.all([listRuns(ctx.client), loadBilan(ctx.client)]);
  const total = [...bilan.values()].reduce(
    (t, b) => ({ actions: t.actions + b.actions, cout: t.cout + b.cout_usd }),
    { actions: 0, cout: 0 },
  );

  return (
    <div className="flex flex-col gap-6">
      {header}

      <div className="grid gap-4 lg:grid-cols-2">
        {AGENTS.map((a, i) => <AgentCard key={a.key} a={a} index={i} bilan={bilan.get(a.key)} />)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-black px-5 py-4 text-white">
        <p className="text-sm">
          <span className="font-heading text-2xl font-black italic">{total.actions}</span> propositions d&apos;agents pour{" "}
          <span className="font-heading text-2xl font-black italic text-brand">{usd(total.cout, 2)}</span> d&apos;IA au total
          <HypotheseBadge show={TARIFS_HYPOTHESE} />
        </p>
        <Link href="/aujourdhui" className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-black hover:opacity-90">
          Voir ce qu&apos;il reste à valider <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2"><Bot className="size-4" aria-hidden />Journal des 200 derniers passages</h2>
        {runs.length === 0 ? (
          <EmptyState title="Aucun run d'agent pour l'instant.">
            Collez un email dans Leads, posez une question à l&apos;analyste, ou lancez la prospection.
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
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fmtDateTime(r.created_at)}</td>
                    <td className="px-3 py-2 whitespace-nowrap"><AgentBadge agent={r.agent} /></td>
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
      </section>
    </div>
  );
}
