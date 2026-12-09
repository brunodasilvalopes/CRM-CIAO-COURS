import type { Metadata } from "next";
import { ActionForm, Field } from "@/components/action-form";
import { AccessDenied, DbMissing, EmptyState, Options, selectClass } from "@/components/crm";
import { Input } from "@/components/ui/input";
import { listComptes } from "@/lib/data/read";
import { GOUTS } from "@/lib/domain";
import { pageContext, sp } from "@/lib/page";
import { parisDay } from "@/lib/rules/dates";
import { addReleveAction } from "../actions";

export const metadata: Metadata = { title: "Relevé — Ciao Pro" };

/** Saisie mobile d'un relevé en moins de 20 s : compte, canettes vendues, stock restant. */
export default async function RelevePage({ searchParams }: PageProps<"/releve">) {
  const ctx = await pageContext("/releve");
  if (!ctx.allowed) return <AccessDenied />;
  const preselect = sp((await searchParams).compte);
  const today = parisDay(ctx.now);
  // Clients d'abord (ceux qui ont du stock chez eux), puis les autres comptes non perdus.
  const comptes = ctx.client
    ? (await listComptes(ctx.client, ctx.now))
        .filter((c) => c.statut !== "perdu")
        .sort((a, b) => Number(b.nb_commandes > 0) - Number(a.nb_commandes > 0) || a.nom.localeCompare(b.nom, "fr"))
    : [];

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <h1 className="text-2xl font-semibold">Relevé de stock</h1>
      {!ctx.client ? <DbMissing /> : null}
      {ctx.client && comptes.length === 0 ? <EmptyState title="Aucun compte.">Créez d&apos;abord un compte dans l&apos;écran Comptes.</EmptyState> : null}
      <ActionForm action={addReleveAction} submitLabel="Enregistrer" disabled={!ctx.client || comptes.length === 0} className="[&_input]:h-11 [&_select]:h-11">
        <Field label="Compte" htmlFor="compte_id">
          <select id="compte_id" name="compte_id" required className={selectClass} defaultValue={preselect}>
            <option value="" disabled>
              Choisir un compte
            </option>
            {comptes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nom} — {c.ville}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Canettes vendues depuis le dernier relevé" htmlFor="canettes_vendues">
          <Input id="canettes_vendues" name="canettes_vendues" type="number" inputMode="numeric" min={0} step={1} required />
        </Field>
        <Field label="Stock restant (canettes)" htmlFor="stock_restant">
          <Input id="stock_restant" name="stock_restant" type="number" inputMode="numeric" min={0} step={1} required />
        </Field>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Goût le plus vendu, date</summary>
          <div className="mt-3 flex flex-col gap-3">
            <Field label="Goût le plus vendu" htmlFor="gout_top">
              <select id="gout_top" name="gout_top" className={selectClass} defaultValue="">
                <Options map={GOUTS} empty="—" />
              </select>
            </Field>
            <Field label="Relevé du" htmlFor="releve_le">
              <Input id="releve_le" name="releve_le" type="date" max={today} defaultValue={today} />
            </Field>
          </div>
        </details>
      </ActionForm>
    </div>
  );
}
