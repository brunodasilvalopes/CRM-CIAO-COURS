import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { AccessDenied, DbMissing, EmptyState, fmtDateTime, selectClass } from "@/components/crm";
import { assignableUsers } from "@/lib/data/comptes";
import { listLeads } from "@/lib/data/read";
import { LEAD_CATEGORIES, label } from "@/lib/domain";
import { pageContext } from "@/lib/page";
import { assignLeadAction } from "../actions";

export const metadata: Metadata = { title: "Leads — Ciao Pro" };

function delai(min: number | null): string {
  if (min === null) return "—";
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} j`;
}

export default async function LeadsPage() {
  const ctx = await pageContext("/leads");
  if (!ctx.allowed) return <AccessDenied />;
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Leads entrants</h1>
        <DbMissing />
      </div>
    );
  }
  const leads = await listLeads(ctx.client, ctx.now);
  const canAssign = ctx.can("leads:attribuer");
  const users = assignableUsers();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Leads entrants</h1>
      {leads.length === 0 ? (
        <EmptyState title="Aucun lead pour l'instant.">Les messages du formulaire et les emails collés arriveront ici (agent revenue, jalon suivant).</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Reçu</th>
                <th className="px-3 py-2">Expéditeur</th>
                <th className="px-3 py-2">Catégorie</th>
                <th className="px-3 py-2">Délai de réponse</th>
                <th className="px-3 py-2">Responsable</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className="border-t align-top">
                  <td className="px-3 py-2 tabular-nums">{fmtDateTime(l.recu_at)}</td>
                  <td className="max-w-xs px-3 py-2">
                    <div className="font-medium">{l.expediteur_nom ?? l.expediteur_email ?? "Inconnu"}</div>
                    <div className="line-clamp-2 text-xs text-muted-foreground">{l.contenu}</div>
                    {l.compte_id ? (
                      <Link href={`/comptes/${l.compte_id}`} className="text-xs underline">
                        Voir le compte
                      </Link>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{label(LEAD_CATEGORIES, l.categorie)}</td>
                  <td className={l.en_attente && (l.delai_min ?? 0) > 60 ? "px-3 py-2 font-medium text-orange-700 dark:text-orange-400" : "px-3 py-2"}>
                    {l.en_attente ? `en attente depuis ${delai(l.delai_min)}` : delai(l.delai_min)}
                  </td>
                  <td className="px-3 py-2">
                    {canAssign ? (
                      <ActionForm action={assignLeadAction} submitLabel="Attribuer" resetOnSuccess={false} className="min-w-48">
                        <input type="hidden" name="lead_id" value={l.id} />
                        <select name="responsable" aria-label="Responsable" className={selectClass} defaultValue={l.responsable ?? ""} required>
                          <option value="" disabled>
                            Choisir
                          </option>
                          {users.map((u) => (
                            <option key={u.email} value={u.email}>
                              {u.name}
                            </option>
                          ))}
                        </select>
                      </ActionForm>
                    ) : (
                      (l.responsable ?? "—")
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
