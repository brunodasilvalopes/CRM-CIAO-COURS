/** Composants métier : badges, jauge de stock, états « base non configurée » et « accès refusé ». */
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUT_LABEL, isStatut } from "@/lib/rules/statuts";
import type { Score } from "@/lib/rules/score";
import { cn } from "@/lib/utils";

const STATUT_COLOR: Record<string, string> = {
  recommande: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  a_risque: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  perdu: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
};

export function StatusBadge({ statut }: { statut: string }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", STATUT_COLOR[statut] ?? "bg-muted text-muted-foreground")}>
      {isStatut(statut) ? STATUT_LABEL[statut] : statut}
    </span>
  );
}

const CLASSE_COLOR = {
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground ring-1 ring-foreground/20",
  C: "bg-muted text-muted-foreground",
} as const;

export function ScoreBadge({ score, exclusion }: { score: Score | null; exclusion?: string | null }) {
  if (!score) {
    return (
      <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={exclusion ?? undefined}>
        Exclu{exclusion ? ` · ${exclusion}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs" title={`Profil ${score.profil}/60 · signaux ${score.signaux}/40`}>
      <span className={cn("inline-flex size-5 items-center justify-center rounded-full font-semibold", CLASSE_COLOR[score.classe])}>{score.classe}</span>
      <span className="tabular-nums text-muted-foreground">{score.total}</span>
    </span>
  );
}

export function HypotheseBadge({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return <span className="ml-1 inline-flex rounded-full bg-amber-100 px-1.5 py-0.5 text-[0.7rem] font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">hypothèse</span>;
}

/** Jauge des jours de stock : rouge sous le délai de réappro (livraison + sécurité), orange sous 2×, vert au-delà. */
export function StockGauge({ jours, seuil }: { jours: number | null; seuil: number }) {
  if (jours === null) return <span className="text-xs text-muted-foreground">Stock inconnu</span>;
  const j = Math.floor(jours);
  const color = j <= seuil ? "bg-red-500" : j <= 2 * seuil ? "bg-orange-500" : "bg-green-600";
  const pct = Math.min(100, Math.round((jours / (3 * Math.max(seuil, 1))) * 100));
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <span className="h-2 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className={cn("block h-full", color)} style={{ width: `${pct}%` }} />
      </span>
      <span className="tabular-nums">{j} j</span>
    </span>
  );
}

export function DbMissing() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Base non configurée</CardTitle>
        <CardDescription>Les données ne peuvent pas être lues ni écrites : les formulaires sont désactivés.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        Renseignez <code className="rounded bg-muted px-1">DATABASE_URL</code> et <code className="rounded bg-muted px-1">DATABASE_READONLY_URL</code> dans <code className="rounded bg-muted px-1">.env.local</code>,
        puis lancez <code className="rounded bg-muted px-1">pnpm db:migrate</code> et <code className="rounded bg-muted px-1">pnpm db:seed</code>.
      </CardContent>
    </Card>
  );
}

export function AccessDenied() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Accès refusé</CardTitle>
        <CardDescription>Votre rôle ne permet pas d&apos;ouvrir cet écran.</CardDescription>
      </CardHeader>
    </Card>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed p-6 text-sm">
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-1 text-muted-foreground">{children}</div> : null}
    </div>
  );
}

/** Options d'un <select> depuis une table clé → libellé (option vide en tête si `empty`). */
export function Options({ map, empty }: { map: Record<string, string>; empty?: string }) {
  return (
    <>
      {empty !== undefined ? <option value="">{empty}</option> : null}
      {Object.entries(map).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </>
  );
}

export const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

export const fmtDate = (d: Date | null | undefined) =>
  d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" }) : "—";
export const fmtDateTime = (d: Date | null | undefined) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
/** Jour YYYY-MM-DD → JJ/MM/AAAA. */
export const fmtDay = (day: string | null | undefined) => (day ? day.split("-").reverse().join("/") : "—");
