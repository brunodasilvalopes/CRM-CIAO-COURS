import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field } from "@/components/action-form";
import {
  AccessDenied,
  DbMissing,
  EmptyState,
  HypotheseBadge,
  Options,
  ScoreBadge,
  StatusBadge,
  StockGauge,
  fmtDate,
  fmtDateTime,
  fmtDay,
  selectClass,
} from "@/components/crm";
import { Input } from "@/components/ui/input";
import { getCompteView } from "@/lib/data/read";
import { ACTIVITE_TYPES, CONTACT_ROLES, GOUTS, OFFRES, POINTS_DE_VENTE, SEGMENTS, label } from "@/lib/domain";
import { pageContext } from "@/lib/page";
import { parisDay } from "@/lib/rules/dates";
import { EXCLUSION_LABEL, type Exclusion } from "@/lib/rules/exclusions";
import { RAISON_PERTE_LABEL, STATUTS, STATUT_LABEL } from "@/lib/rules/statuts";
import { addActiviteAction, addCommandeAction, addReleveAction, changeStatutAction, markLivreeAction } from "../../actions";

export const metadata: Metadata = { title: "Fiche compte — Ciao Pro" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION_LABEL = { email_relance: "Relance stock à proposer", appel_suivi: "Appel de suivi à faire", alerte: "Alerte : vérifier les relevés" } as const;

export default async function CompteFichePage({ params }: PageProps<"/comptes/[id]">) {
  const ctx = await pageContext("/comptes");
  if (!ctx.allowed) return <AccessDenied />;
  const { id } = await params;
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        <h1>Fiche compte</h1>
        <DbMissing />
      </div>
    );
  }
  const view = UUID_RE.test(id) ? await getCompteView(ctx.client, id.toLowerCase(), ctx.now) : null;
  if (!view) {
    return (
      <EmptyState title="Compte introuvable.">
        <Link href="/comptes" className="underline">
          Retour à la liste des comptes
        </Link>
      </EmptyState>
    );
  }
  const { compte, score, plan, params: rules } = view;
  const canWrite = ctx.can("comptes:ecrire");
  const canPerdu = ctx.can("comptes:perdu");
  const today = parisDay(ctx.now);
  const seuilStock = rules.values.delai_livraison_jours + rules.values.securite_jours;
  const statutsPermis = Object.fromEntries(STATUTS.filter((s) => canPerdu || s !== "perdu").map((s) => [s, STATUT_LABEL[s]]));
  const hidden = <input type="hidden" name="compte_id" value={compte.id} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/comptes" className="text-sm text-muted-foreground hover:underline">
          ← Comptes
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1>{compte.nom}</h1>
          <StatusBadge statut={compte.statut} />
          <ScoreBadge score={score} exclusion={view.exclusion} />
          {view.oppose ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-900/40 dark:text-red-300">Opposition RGPD</span> : null}
        </div>
        {compte.raison_perte ? <p className="text-sm text-muted-foreground">Raison de perte : {compte.raison_perte}</p> : null}
      </div>

      <div className="grid divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Stat label="Prochaine action">
          <p className="font-medium">{plan.action ? ACTION_LABEL[plan.action] : view.prochaine ? view.prochaine.action : "Rien à faire"}</p>
          <p className="text-xs text-muted-foreground">
            {view.prochaine?.at ? fmtDate(view.prochaine.at) : plan.action ? plan.raison : ""}
          </p>
        </Stat>
        <Stat label="Stock">
          <StockGauge jours={plan.jours_de_stock} seuil={seuilStock} />
          <p className="text-xs text-muted-foreground">
            Relance {fmtDay(plan.date_relance)} · {plan.quantite} cartons suggérés
            <HypotheseBadge show={rules.hypothese.couverture_cible_jours || rules.hypothese.minimum_commande_cartons} />
          </p>
        </Stat>
        <Stat label="Score">
          {view.exclusion ? (
            <p className="text-sm">Exclu : {EXCLUSION_LABEL[view.exclusion as Exclusion]}</p>
          ) : score ? (
            <p className="text-2xl font-semibold tabular-nums">
              {score.total}
              <span className="ml-2 text-sm font-medium text-muted-foreground">classe {score.classe}</span>
            </p>
          ) : null}
        </Stat>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        <section className="flex flex-col gap-3 md:col-span-2">
          <h2>Historique</h2>
          {view.timeline.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Rien pour l&apos;instant : ajoutez une activité.</p>
          ) : (
            <ol className="divide-y rounded-xl border bg-card">
              {view.timeline.map((e) => (
                <li key={`${e.kind}-${e.id}`} className="flex gap-4 px-4 py-3 text-sm">
                  <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{fmtDateTime(e.at)}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{e.kind === "activite" ? label(ACTIVITE_TYPES, e.titre) : e.titre}</span>
                    {e.detail ? <span className="block truncate text-muted-foreground">{e.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2>Infos</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Segment</dt>
              <dd>{label(SEGMENTS, compte.segment)}</dd>
              <dt className="text-muted-foreground">Ville</dt>
              <dd>{compte.ville}</dd>
              <dt className="text-muted-foreground">Vente</dt>
              <dd>{label(POINTS_DE_VENTE, compte.point_de_vente)}</dd>
              <dt className="text-muted-foreground">Adhérents</dt>
              <dd>{compte.adherents_estimes ?? "—"}</dd>
            </dl>
          </section>
          <section className="flex flex-col gap-3">
            <h2>Contacts</h2>
            {view.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun contact.</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {view.contacts.map((c) => (
                  <li key={c.id}>
                    <p className="font-medium">
                      {c.prenom} {c.nom}
                      {c.opposition ? <span className="ml-2 text-xs text-red-600">opposé</span> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {label(CONTACT_ROLES, c.role)}
                      {c.email ? ` · ${c.email}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {canWrite ? (
        <section className="flex flex-col gap-2">
          <h2>Saisir</h2>
          <div className="divide-y rounded-xl border bg-card">
            <Fold title="Une commande">
              <ActionForm action={addCommandeAction} submitLabel="Enregistrer la commande">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Cartons" htmlFor="cartons">
                    <Input id="cartons" name="cartons" type="number" min={1} step={1} required defaultValue={plan.quantite} />
                  </Field>
                  <Field label="Offre" htmlFor="offre">
                    <select id="offre" name="offre" className={selectClass} defaultValue="grille_pro">
                      <Options map={OFFRES} />
                    </select>
                  </Field>
                  <Field label="Commandée le" htmlFor="commande_le">
                    <Input id="commande_le" name="commande_le" type="date" max={today} defaultValue={today} required />
                  </Field>
                  <Field label="Livrée le (vide si pas encore)" htmlFor="livree_le">
                    <Input id="livree_le" name="livree_le" type="date" max={today} defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Fold>
            <Fold title="Un relevé de stock">
              <ActionForm action={addReleveAction} submitLabel="Enregistrer le relevé">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Canettes vendues" htmlFor="canettes_vendues">
                    <Input id="canettes_vendues" name="canettes_vendues" type="number" min={0} step={1} required inputMode="numeric" />
                  </Field>
                  <Field label="Stock restant" htmlFor="stock_restant">
                    <Input id="stock_restant" name="stock_restant" type="number" min={0} step={1} required inputMode="numeric" />
                  </Field>
                  <Field label="Goût le plus vendu" htmlFor="gout_top">
                    <select id="gout_top" name="gout_top" className={selectClass} defaultValue="">
                      <Options map={GOUTS} empty="—" />
                    </select>
                  </Field>
                  <Field label="Relevé du" htmlFor="releve_le">
                    <Input id="releve_le" name="releve_le" type="date" max={today} defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Fold>
            <Fold title="Une activité">
              <ActionForm action={addActiviteAction} submitLabel="Ajouter l'activité">
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Type" htmlFor="type">
                    <select id="type" name="type" className={selectClass} defaultValue="appel">
                      <Options map={ACTIVITE_TYPES} />
                    </select>
                  </Field>
                  <Field label="Résultat" htmlFor="resultat">
                    <Input id="resultat" name="resultat" required />
                  </Field>
                  <Field label="Prochaine action" htmlFor="prochaine_action">
                    <Input id="prochaine_action" name="prochaine_action" />
                  </Field>
                  <Field label="Le" htmlFor="prochaine_le">
                    <Input id="prochaine_le" name="prochaine_le" type="date" min={today} />
                  </Field>
                </div>
              </ActionForm>
            </Fold>
            {view.commandes.some((c) => !c.livree_at) ? (
              <Fold title="Une livraison">
                <div className="flex flex-col gap-4">
                  {view.commandes
                    .filter((c) => !c.livree_at)
                    .map((c) => (
                      <ActionForm key={c.id} action={markLivreeAction} submitLabel="Marquer livrée">
                        {hidden}
                        <input type="hidden" name="commande_id" value={c.id} />
                        <Field label={`${c.cartons} cartons du ${fmtDate(c.commande_at)} — livrée le`} htmlFor={`livree-${c.id}`}>
                          <Input id={`livree-${c.id}`} name="livree_le" type="date" max={today} defaultValue={today} required />
                        </Field>
                      </ActionForm>
                    ))}
                </div>
              </Fold>
            ) : null}
            <Fold title="Le statut">
              <ActionForm action={changeStatutAction} submitLabel="Changer le statut" resetOnSuccess={false}>
                {hidden}
                <div className="grid gap-3 sm:grid-cols-2">
                  <select name="statut" aria-label="Statut" className={selectClass} defaultValue={compte.statut}>
                    <Options map={statutsPermis} />
                  </select>
                  {canPerdu ? (
                    <select id="raison_perte" name="raison_perte" aria-label="Raison de perte" className={selectClass} defaultValue="">
                      <Options map={RAISON_PERTE_LABEL} empty="Raison (obligatoire si perdu)" />
                    </select>
                  ) : null}
                </div>
              </ActionForm>
            </Fold>
          </div>
        </section>
      ) : null}

      {score && !view.exclusion ? (
        <details className="group text-sm">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            Détail du score
            <HypotheseBadge show={rules.hypothese.score_poids || rules.hypothese.score_seuils} />
          </summary>
          <table className="mt-3 w-full max-w-md">
            <tbody>
              {score.details.map((d) => (
                <tr key={d.critere} className={d.points ? "" : "text-muted-foreground"}>
                  <td className="py-0.5">{d.label}</td>
                  <td className="py-0.5 text-right tabular-nums">
                    {d.points}/{d.max}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium hover:bg-muted/60">
        {title}
        <span className="text-muted-foreground transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}
