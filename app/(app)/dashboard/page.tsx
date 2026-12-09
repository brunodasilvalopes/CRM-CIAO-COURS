import type { Metadata } from "next";
import Link from "next/link";
import { AccessDenied, DbMissing, HypotheseBadge } from "@/components/crm";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TARIFS_HYPOTHESE } from "@/lib/agents/pricing";
import { loadDashboard } from "@/lib/data/dashboard";
import { pageContext } from "@/lib/page";

export const metadata: Metadata = { title: "Tableau de bord — Ciao Pro" };

const eur = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const usd = (n: number | null | undefined, digits = 2) =>
  n === null || n === undefined ? "—" : `${n.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} $`;
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${Math.round(n * 100)} %`);

function Bar({ value }: { value: number }) {
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <span className="block h-full bg-primary" style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </span>
  );
}

function Kpi({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint ? <CardContent className="text-xs text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
}

export default async function DashboardPage() {
  const ctx = await pageContext("/dashboard");
  if (!ctx.allowed) return <AccessDenied />;
  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-2xl font-semibold">Tableau de bord</h1>
      <Link href="/analyste" className={buttonVariants()}>
        Ouvrir l&apos;analyste
      </Link>
    </div>
  );
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <DbMissing />
      </div>
    );
  }
  const { dashboard: d, hypotheseCa } = await loadDashboard(ctx.client, ctx.now);
  const k = d.kpi;

  return (
    <div className="flex flex-col gap-6">
      {header}

      <section aria-labelledby="kpi" className="flex flex-col gap-3">
        <h2 id="kpi" className="text-lg font-medium">
          KPI de la semaine
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Comptes actifs" value={d.comptesActifs} />
          <Kpi label="CA HT sur 30 jours" value={eur(k?.ca_ht_30j)} />
          <Kpi label="Taux de 2e commande" value={pct(d.deuxiemeCommande.taux)} />
          <Kpi label="Délai médian de 1re réponse" value={k?.delai_median_reponse_min === null || !k ? "—" : `${Math.round(k.delai_median_reponse_min)} min`} hint="Leads pros des 7 derniers jours." />
          <Kpi label="Leads sans responsable (> 24 h)" value={pct(k?.part_leads_sans_responsable)} />
          <Kpi label="Clients sans commande depuis 45 j" value={pct(k?.part_sans_commande_45j)} />
          <Kpi label="Coût IA sur 7 jours" value={usd(k?.cout_ia_7j_usd)} />
          <Kpi
            label="Coût IA par compte signé"
            value={
              <>
                {usd(d.coutIa.parCompte, 3)}
                <HypotheseBadge show={TARIFS_HYPOTHESE} />
              </>
            }
            hint={`${usd(d.coutIa.total, 3)} au total ÷ ${d.coutIa.signes} compte(s) avec au moins une commande.`}
          />
        </div>
      </section>

      <section aria-labelledby="objectifs" className="grid gap-3 md:grid-cols-2">
        <h2 id="objectifs" className="sr-only">
          Objectifs 2027
        </h2>
        <Card>
          <CardHeader>
            <CardTitle>Objectif 2027 — {d.objectif.trimestre}</CardTitle>
            <CardDescription>T1 40 · T2 90 · T3 160 · T4 250 comptes actifs.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <span className="tabular-nums">
              {d.objectif.actuel} / {d.objectif.cible} comptes ({pct(d.objectif.progression)})
            </span>
            <Bar value={d.objectif.progression} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>2e commande</CardTitle>
            <CardDescription>
              Objectif 2027 : passer de {pct(d.deuxiemeCommande.depart)} à {pct(d.deuxiemeCommande.cible)} des clients.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <span className="tabular-nums">
              {pct(d.deuxiemeCommande.taux)} aujourd&apos;hui (cible {pct(d.deuxiemeCommande.cible)})
            </span>
            <Bar value={(d.deuxiemeCommande.taux ?? 0) / d.deuxiemeCommande.cible} />
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="fuites" className="flex flex-col gap-3">
        <h2 id="fuites" className="text-lg font-medium">
          Fuites de revenu{" "}
          <span className="text-sm font-normal text-muted-foreground">
            — CA HT à risque : {eur(d.caARisque)}
            <HypotheseBadge show={hypotheseCa} />
          </span>
        </h2>
        <p className="text-xs text-muted-foreground">CA à risque = montant de la dernière commande des clients à risque ou en rupture avant livraison.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {d.fuites.map((f) => (
            <Link key={f.cle} href={f.lien} className="rounded-xl ring-1 ring-foreground/10 p-4 transition-colors hover:bg-muted/50">
              <p className="text-sm text-muted-foreground">{f.titre}</p>
              <p className="text-2xl font-semibold tabular-nums">{f.nb}</p>
              {f.ca_ht !== null ? <p className="text-sm tabular-nums">{eur(f.ca_ht)} HT</p> : null}
              <p className="mt-1 text-xs text-muted-foreground">{f.detail}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
