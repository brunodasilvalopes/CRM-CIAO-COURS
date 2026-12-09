import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field } from "@/components/action-form";
import { AccessDenied, DbMissing, EmptyState, Options, ScoreBadge, StatusBadge, selectClass } from "@/components/crm";
import { Input } from "@/components/ui/input";
import { filterComptes, listComptes, sortByScore } from "@/lib/data/read";
import { CONTACT_ROLES, POINTS_DE_VENTE, SEGMENTS, SOURCES, label } from "@/lib/domain";
import { pageContext, sp } from "@/lib/page";
import { STATUTS, STATUT_LABEL } from "@/lib/rules/statuts";
import { createCompteAction } from "../actions";

export const metadata: Metadata = { title: "Comptes — Ciao Pro" };

export default async function ComptesPage({ searchParams }: PageProps<"/comptes">) {
  const ctx = await pageContext("/comptes");
  if (!ctx.allowed) return <AccessDenied />;
  const q = await searchParams;
  const filters = { q: sp(q.q), statut: sp(q.statut), classe: sp(q.classe), segment: sp(q.segment) };
  const canWrite = ctx.can("comptes:ecrire");

  const items = ctx.client ? sortByScore(filterComptes(await listComptes(ctx.client, ctx.now), filters)) : [];
  const statutMap = Object.fromEntries(STATUTS.map((s) => [s, STATUT_LABEL[s]]));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Comptes</h1>
        <span className="text-sm text-muted-foreground">{ctx.client ? `${items.length} compte(s)` : ""}</span>
      </div>

      {!ctx.client ? <DbMissing /> : null}

      <form method="get" className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="search">
        <Input name="q" placeholder="Rechercher (nom, ville, responsable)" defaultValue={filters.q} className="col-span-2" aria-label="Recherche" />
        <select name="statut" defaultValue={filters.statut} className={selectClass} aria-label="Statut">
          <Options map={statutMap} empty="Tous les statuts" />
        </select>
        <select name="classe" defaultValue={filters.classe} className={selectClass} aria-label="Classe">
          <Options map={{ A: "Classe A", B: "Classe B", C: "Classe C", exclu: "Exclus" }} empty="Toutes les classes" />
        </select>
        <div className="flex gap-2">
          <select name="segment" defaultValue={filters.segment} className={selectClass} aria-label="Segment">
            <Options map={SEGMENTS} empty="Tous les segments" />
          </select>
          <button type="submit" className="rounded-lg border px-3 text-sm hover:bg-muted">
            Filtrer
          </button>
        </div>
      </form>

      {ctx.client && items.length === 0 ? (
        <EmptyState title="Aucun compte ne correspond.">
          Élargissez les filtres, ou créez un compte ci-dessous (ou lancez <code>pnpm db:seed</code> pour la démo).
        </EmptyState>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Compte</th>
                <th className="px-3 py-2">Score</th>
                <th className="px-3 py-2">Statut</th>
                <th className="px-3 py-2">Segment</th>
                <th className="px-3 py-2">Ville</th>
                <th className="px-3 py-2">Responsable</th>
                <th className="px-3 py-2 text-right">Commandes</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/comptes/${c.id}`} className="hover:underline">
                      {c.nom}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <ScoreBadge score={c.score} exclusion={c.exclusion_calculee} />
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge statut={c.statut} />
                  </td>
                  <td className="px-3 py-2">{label(SEGMENTS, c.segment)}</td>
                  <td className="px-3 py-2">{c.ville}</td>
                  <td className="px-3 py-2 text-muted-foreground">{c.responsable ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.nb_commandes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {canWrite ? (
        <details className="rounded-xl p-4 ring-1 ring-foreground/10" open={ctx.client !== null && items.length === 0 && !filters.q}>
          <summary className="cursor-pointer font-medium">Nouveau compte</summary>
          <ActionForm action={createCompteAction} submitLabel="Créer le compte" disabled={!ctx.client} className="mt-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Nom du lieu *" htmlFor="nom">
                <Input id="nom" name="nom" required />
              </Field>
              <Field label="Ville *" htmlFor="ville">
                <Input id="ville" name="ville" required />
              </Field>
              <Field label="Code postal" htmlFor="code_postal">
                <Input id="code_postal" name="code_postal" inputMode="numeric" pattern="\d{5}" />
              </Field>
              <Field label="Segment" htmlFor="segment">
                <select id="segment" name="segment" className={selectClass} defaultValue="salle_independante">
                  <Options map={SEGMENTS} />
                </select>
              </Field>
              <Field label="Point de vente" htmlFor="point_de_vente">
                <select id="point_de_vente" name="point_de_vente" className={selectClass} defaultValue="inconnu">
                  <Options map={POINTS_DE_VENTE} />
                </select>
              </Field>
              <Field label="Adhérents ou clients/semaine" htmlFor="adherents_estimes">
                <Input id="adherents_estimes" name="adherents_estimes" type="number" min={0} />
              </Field>
              <Field label="Public 18–34 ans" htmlFor="public_18_34">
                <select id="public_18_34" name="public_18_34" className={selectClass} defaultValue="">
                  <Options map={{ oui: "Oui", non: "Non" }} empty="Inconnu" />
                </select>
              </Field>
              <Field label="Surtout des mineurs" htmlFor="mineurs">
                <select id="mineurs" name="mineurs" className={selectClass} defaultValue="">
                  <Options map={{ oui: "Oui", non: "Non" }} empty="Inconnu" />
                </select>
              </Field>
              <Field label="Exclusivité (marque)" htmlFor="exclusivite" hint="Laisser vide s'il n'y en a pas.">
                <Input id="exclusivite" name="exclusivite" />
              </Field>
              <Field label="Source" htmlFor="source">
                <select id="source" name="source" className={selectClass} defaultValue="prospection">
                  <Options map={SOURCES} />
                </select>
              </Field>
              <Field label="Prénom du contact" htmlFor="contact_prenom">
                <Input id="contact_prenom" name="contact_prenom" />
              </Field>
              <Field label="Nom du contact" htmlFor="contact_nom">
                <Input id="contact_nom" name="contact_nom" />
              </Field>
              <Field label="Email du contact" htmlFor="contact_email">
                <Input id="contact_email" name="contact_email" type="email" />
              </Field>
              <Field label="Rôle du contact" htmlFor="contact_role">
                <select id="contact_role" name="contact_role" className={selectClass} defaultValue="gerant">
                  <Options map={CONTACT_ROLES} />
                </select>
              </Field>
            </div>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
