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
        <h1 className="text-2xl font-semibold">Aujourd&apos;hui</h1>
        <DbMissing />
      </div>
    );
  }
  const d = await loadAujourdhui(ctx.client, ctx.now);
  const canDecide = ctx.can("actions:decider");
  const rien = d.actions.length + d.leads.length + d.comptesA.length + d.relances.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Aujourd&apos;hui</h1>
        <span className="text-sm text-muted-foreground">
          {d.actions.length} à décider · raccourcis V / E / R sur la carte sélectionnée
        </span>
      </div>

      {rien ? (
        <EmptyState title="Rien d'urgent pour l'instant.">
          Collez un email reçu dans <Link href="/leads" className="underline">Leads</Link> pour que l&apos;agent revenue propose une réponse, ou ouvrez les{" "}
          <Link href="/comptes" className="underline">comptes</Link>.
        </EmptyState>
      ) : null}

      {d.actions.length ? (
        <section className="flex flex-col gap-3" aria-label="Actions des agents">
          <h2 className="text-lg font-medium">À valider</h2>
          {d.actions.map((a) => (
            <ActionCard key={a.id} action={a} canDecide={canDecide} />
          ))}
        </section>
      ) : null}

      {d.leads.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">Leads de moins d&apos;une heure</h2>
          <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
            {d.leads.map((l) => (
              <li key={l.id} className="px-3 py-2 text-sm">
                <span className="tabular-nums text-muted-foreground">{fmtDateTime(l.recu_at)}</span> · {l.expediteur_nom ?? l.expediteur_email} ·{" "}
                {l.compte_id ? <Link href={`/comptes/${l.compte_id}`} className="underline">fiche</Link> : <Link href="/leads" className="underline">leads</Link>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.relances.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">Relances du jour (pas encore rédigées)</h2>
          <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
            {d.relances.map(({ compte, plan }) => (
              <li key={compte.id} className="px-3 py-2 text-sm">
                <Link href={`/comptes/${compte.id}`} className="font-medium underline">{compte.nom}</Link> · {plan.action ? RELANCE_LABEL[plan.action] : ""} · {plan.raison}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.comptesA.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">Comptes A à appeler cette semaine</h2>
          <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
            {d.comptesA.map((c) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <ScoreBadge score={c.score} />
                <Link href={`/comptes/${c.id}`} className="font-medium underline">{c.nom}</Link>
                <span className="text-muted-foreground">{c.ville}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
