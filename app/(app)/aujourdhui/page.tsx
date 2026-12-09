import type { Metadata } from "next";
import Link from "next/link";
import { ActionCard } from "@/components/action-card";
import { AccessDenied, DbMissing, EmptyState, ScoreBadge, fmtDateTime } from "@/components/crm";
import { loadAujourdhui } from "@/lib/data/aujourdhui";
import { pageContext } from "@/lib/page";

export const metadata: Metadata = { title: "Aujourd'hui — Ciao Pro" };

const RELANCE_LABEL = { email_relance: "Relance stock", appel_suivi: "Appel de suivi", alerte: "Alerte relevés" } as const;

/** File unique triée par urgence : actions d'agents à décider, leads < 1 h, comptes A, relances du jour. */
export default async function AujourdhuiPage() {
  const ctx = await pageContext("/aujourdhui");
  if (!ctx.allowed) return <AccessDenied />;
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        <h1>Aujourd&apos;hui</h1>
        <DbMissing />
      </div>
    );
  }
  const d = await loadAujourdhui(ctx.client, ctx.now);
  const canDecide = ctx.can("actions:decider");
  const rien = d.actions.length + d.leads.length + d.comptesA.length + d.relances.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1>Aujourd&apos;hui</h1>
        <span className="text-sm text-muted-foreground">{d.actions.length} à décider</span>
      </div>

      {rien ? (
        <EmptyState title="Rien d'urgent pour l'instant.">
          Collez un email reçu dans <Link href="/leads" className="underline">Leads</Link> pour que l&apos;agent revenue propose une réponse, ou ouvrez les{" "}
          <Link href="/comptes" className="underline">comptes</Link>.
        </EmptyState>
      ) : null}

      {d.actions.length ? (
        <section className="flex flex-col gap-3" aria-label="Actions des agents">
          <h2>À valider</h2>
          {d.actions.map((a) => (
            <ActionCard key={a.id} action={a} canDecide={canDecide} />
          ))}
        </section>
      ) : null}

      {d.leads.length ? (
        <section className="flex flex-col gap-2">
          <h2>Nouveaux leads</h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {d.leads.map((l) => (
              <li key={l.id}>
                <Link href={l.compte_id ? `/comptes/${l.compte_id}` : "/leads"} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/60">
                  <span className="font-medium">{l.expediteur_nom ?? l.expediteur_email}</span>
                  <span className="tabular-nums text-muted-foreground">{fmtDateTime(l.recu_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.relances.length ? (
        <section className="flex flex-col gap-2">
          <h2>Relances du jour</h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {d.relances.map(({ compte, plan }) => (
              <li key={compte.id}>
                <Link href={`/comptes/${compte.id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/60">
                  <span className="min-w-0 truncate font-medium">{compte.nom}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="hidden text-muted-foreground sm:inline">{plan.action ? RELANCE_LABEL[plan.action] : ""}</span>
                    <StockPill jours={plan.jours_de_stock} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.comptesA.length ? (
        <section className="flex flex-col gap-2">
          <h2>À appeler cette semaine</h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {d.comptesA.map((c) => (
              <li key={c.id}>
                <Link href={`/comptes/${c.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/60">
                  <ScoreBadge score={c.score} />
                  <span className="font-medium">{c.nom}</span>
                  <span className="ml-auto text-muted-foreground">{c.ville}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function StockPill({ jours }: { jours: number | null }) {
  if (jours === null) return <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">suivi</span>;
  const j = Math.max(0, Math.floor(jours));
  const tone = j <= 2 ? "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300" : j <= 7 ? "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300" : "bg-muted text-muted-foreground";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${tone}`}>{j} j de stock</span>;
}
