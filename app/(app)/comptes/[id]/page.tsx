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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getCompteView } from "@/lib/data/read";
import { ACTIVITE_TYPES, CONTACT_ROLES, GOUTS, OFFRES, POINTS_DE_VENTE, SEGMENTS, SOURCES, label } from "@/lib/domain";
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
        <h1 className="text-2xl font-semibold">Fiche compte</h1>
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
          <h1 className="text-2xl font-semibold">{compte.nom}</h1>
          <StatusBadge statut={compte.statut} />
          <ScoreBadge score={score} exclusion={view.exclusion} />
          {view.oppose ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-900/40 dark:text-red-300">Opposition RGPD</span> : null}
        </div>
        {compte.raison_perte ? <p className="text-sm text-muted-foreground">Raison de perte : {compte.raison_perte}</p> : null}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Prochaine action</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {plan.action ? <p className="font-medium">{ACTION_LABEL[plan.action]}</p> : null}
            <p className="text-muted-foreground">{plan.raison}</p>
            {view.prochaine ? (
              <p>
                Prévu : {view.prochaine.action}
                {view.prochaine.at ? ` (${fmtDate(view.prochaine.at)})` : ""}
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Stock</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <StockGauge jours={plan.jours_de_stock} seuil={seuilStock} />
            <p>Date de relance : {fmtDay(plan.date_relance)}</p>
            <p>
              Quantité suggérée : <strong>{plan.quantite} cartons</strong>
              <HypotheseBadge show={rules.hypothese.couverture_cible_jours || rules.hypothese.minimum_commande_cartons} />
            </p>
            {plan.canettes_par_jour !== null ? <p className="text-muted-foreground">{plan.canettes_par_jour.toFixed(1)} canettes/jour</p> : null}
            {plan.releve_perime ? <p className="text-muted-foreground">Dernier relevé antérieur à la dernière livraison.</p> : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Identité</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <span className="text-muted-foreground">Segment</span>
            <span>{label(SEGMENTS, compte.segment)}</span>
            <span className="text-muted-foreground">Ville</span>
            <span>
              {compte.ville} {compte.code_postal}
            </span>
            <span className="text-muted-foreground">Point de vente</span>
            <span>{label(POINTS_DE_VENTE, compte.point_de_vente)}</span>
            <span className="text-muted-foreground">Adhérents</span>
            <span>{compte.adherents_estimes ?? "inconnu"}</span>
            <span className="text-muted-foreground">Source</span>
            <span>{label(SOURCES, compte.source)}</span>
            <span className="text-muted-foreground">Responsable</span>
            <span className="truncate">{compte.responsable ?? "—"}</span>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              Score détaillé
              <HypotheseBadge show={rules.hypothese.score_poids || rules.hypothese.score_seuils} />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {view.exclusion ? (
              <p>Compte exclu : {EXCLUSION_LABEL[view.exclusion as Exclusion]}. Pas de score ni de brouillon commercial.</p>
            ) : score ? (
              <table className="w-full">
                <tbody>
                  {score.details.map((d) => (
                    <tr key={d.critere} className={d.points ? "" : "text-muted-foreground"}>
                      <td className="py-0.5">{d.label}</td>
                      <td className="py-0.5 text-right tabular-nums">
                        {d.points}/{d.max}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium">
                    <td className="pt-1">
                      Total (profil {score.profil} + signaux {score.signaux}) · classe {score.classe}
                    </td>
                    <td className="pt-1 text-right tabular-nums">{score.total}</td>
                  </tr>
                </tbody>
              </table>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Contacts</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {view.contacts.length === 0 ? (
              <p className="text-muted-foreground">Aucun contact.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {view.contacts.map((c) => (
                  <li key={c.id}>
                    {c.prenom} {c.nom} · {label(CONTACT_ROLES, c.role)}
                    {c.email ? ` · ${c.email}` : ""}
                    {c.opposition ? " · opposé" : ""}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {canWrite ? (
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Ajouter une commande</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={addCommandeAction} submitLabel="Enregistrer la commande">
                {hidden}
                <Field label="Cartons" htmlFor="cartons">
                  <Input id="cartons" name="cartons" type="number" min={1} step={1} required defaultValue={plan.quantite} />
                </Field>
                <Field label="Commandée le" htmlFor="commande_le">
                  <Input id="commande_le" name="commande_le" type="date" max={today} defaultValue={today} required />
                </Field>
                <Field label="Livrée le" htmlFor="livree_le" hint="Videz le champ si la commande n'est pas encore livrée.">
                  <Input id="livree_le" name="livree_le" type="date" max={today} defaultValue={today} />
                </Field>
                <Field label="Offre" htmlFor="offre">
                  <select id="offre" name="offre" className={selectClass} defaultValue="grille_pro">
                    <Options map={OFFRES} />
                  </select>
                </Field>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Ajouter un relevé</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={addReleveAction} submitLabel="Enregistrer le relevé">
                {hidden}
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
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Ajouter une activité</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={addActiviteAction} submitLabel="Ajouter l'activité">
                {hidden}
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
              </ActionForm>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Frise</CardTitle>
          </CardHeader>
          <CardContent>
            {view.timeline.length === 0 ? (
              <p className="text-sm text-muted-foreground">Rien pour l&apos;instant : ajoutez une activité.</p>
            ) : (
              <ol className="flex flex-col gap-2 text-sm">
                {view.timeline.map((e) => (
                  <li key={`${e.kind}-${e.id}`} className="flex gap-3 border-l-2 pl-3">
                    <span className="w-28 shrink-0 text-muted-foreground tabular-nums">{fmtDateTime(e.at)}</span>
                    <span>
                      <span className="font-medium">{e.kind === "activite" ? label(ACTIVITE_TYPES, e.titre) : e.titre}</span>
                      <span className="text-muted-foreground"> — {e.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
        <div className="flex flex-col gap-4">
          {canWrite ? (
            <Card>
              <CardHeader>
                <CardTitle>Changer le statut</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm action={changeStatutAction} submitLabel="Changer le statut" resetOnSuccess={false}>
                  {hidden}
                  <select name="statut" aria-label="Statut" className={selectClass} defaultValue={compte.statut}>
                    <Options map={statutsPermis} />
                  </select>
                  {canPerdu ? (
                    <Field label="Raison (obligatoire pour « Perdu »)" htmlFor="raison_perte">
                      <select id="raison_perte" name="raison_perte" className={selectClass} defaultValue="">
                        <Options map={RAISON_PERTE_LABEL} empty="—" />
                      </select>
                    </Field>
                  ) : null}
                </ActionForm>
              </CardContent>
            </Card>
          ) : null}
          {canWrite && view.commandes.some((c) => !c.livree_at) ? (
            <Card>
              <CardHeader>
                <CardTitle>Commandes non livrées</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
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
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
