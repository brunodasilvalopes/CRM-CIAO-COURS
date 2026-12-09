import type { Metadata } from "next";
import { AccessDenied, DbMissing, Options, selectClass } from "@/components/crm";
import { filterComptes, listComptes, sortByScore } from "@/lib/data/read";
import { SEGMENTS } from "@/lib/domain";
import { pageContext, sp } from "@/lib/page";
import { Kanban } from "./kanban";

export const metadata: Metadata = { title: "Pipeline — Ciao Pro" };

export default async function PipelinePage({ searchParams }: PageProps<"/pipeline">) {
  const ctx = await pageContext("/pipeline");
  if (!ctx.allowed) return <AccessDenied />;
  const q = await searchParams;
  const filters = { responsable: sp(q.responsable), segment: sp(q.segment) };
  if (!ctx.client) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Pipeline</h1>
        <DbMissing />
      </div>
    );
  }
  const all = await listComptes(ctx.client, ctx.now);
  const responsables = Object.fromEntries([...new Set(all.map((c) => c.responsable).filter((r): r is string => !!r))].sort().map((r) => [r, r]));
  const items = sortByScore(filterComptes(all, filters));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Pipeline</h1>
        <form method="get" className="flex flex-wrap gap-2">
          <select name="responsable" defaultValue={filters.responsable} className={selectClass} aria-label="Responsable">
            <Options map={responsables} empty="Tous les responsables" />
          </select>
          <select name="segment" defaultValue={filters.segment} className={selectClass} aria-label="Segment">
            <Options map={SEGMENTS} empty="Tous les segments" />
          </select>
          <button type="submit" className="rounded-lg border px-3 text-sm hover:bg-muted">
            Filtrer
          </button>
        </form>
      </div>
      <p className="text-sm text-muted-foreground">Glissez une carte d&apos;une colonne à l&apos;autre pour changer son statut.</p>
      <Kanban
        cards={items.map((c) => ({ id: c.id, nom: c.nom, ville: c.ville, statut: c.statut, score: c.score, exclusion: c.exclusion_calculee }))}
        canWrite={ctx.can("comptes:ecrire")}
        canPerdu={ctx.can("comptes:perdu")}
      />
    </div>
  );
}
