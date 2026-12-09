/** File « Aujourd'hui » : actions d'agents à décider, leads de moins d'1 h, comptes A, relances du jour. */
import type { DbClient, Row } from "../db";
import { parsePayload } from "../agents/actions";
import { run } from "../queries";
import { toDate } from "../rules/dates";
import { listComptes, listLeads, listRelances, sortByScore, type CompteListItem, type LeadItem, type RelanceItem } from "./read";
import { str } from "./rows";

export type ActionView = {
  id: string;
  agent: string;
  type: string;
  compte_id: string | null;
  created_at: Date | null;
  titre: string;
  pourquoi: string[];
  to: string | null;
  objet: string | null;
  corps: string | null;
  hypothese: boolean;
  cout_usd: number;
  trace_id: string;
};

const URGENCE: Record<string, number> = {
  email_reponse: 0,
  email_relance: 1,
  appel_suivi: 2,
  appel_prospection: 3,
  relance_prospection: 4,
  email_prospection: 5,
  alerte: 6,
};

export function toActionView(r: Row): ActionView {
  const p = parsePayload(r.payload);
  return {
    id: str(r.id),
    agent: str(r.agent),
    type: str(r.type),
    compte_id: r.compte_id ? str(r.compte_id) : null,
    created_at: toDate(r.created_at),
    titre: p.titre || str(r.type),
    pourquoi: Array.isArray(p.pourquoi) ? p.pourquoi.map(String) : [],
    to: typeof p.to === "string" ? p.to : null,
    objet: typeof p.objet === "string" ? p.objet : null,
    corps: typeof p.corps === "string" ? p.corps : null,
    hypothese: p.offre_hypothese === true,
    cout_usd: Number(r.cout_usd) || 0,
    trace_id: str(r.trace_id),
  };
}

/** Urgence : réponses aux leads, puis relances, appels de suivi, prospection (appel, relance, premier email), alertes ; à urgence égale, la plus ancienne d'abord. */
export function sortActions(xs: ActionView[]): ActionView[] {
  return [...xs].sort(
    (a, b) => (URGENCE[a.type] ?? 9) - (URGENCE[b.type] ?? 9) || (a.created_at?.getTime() ?? 0) - (b.created_at?.getTime() ?? 0),
  );
}

export type Aujourdhui = { actions: ActionView[]; leads: LeadItem[]; comptesA: CompteListItem[]; relances: RelanceItem[] };

export async function loadAujourdhui(client: DbClient, now: Date): Promise<Aujourdhui> {
  const [actionsRaw, leads, comptes, relances] = await Promise.all([
    run(client, "actions_par_statut", { statut: "proposee" }),
    listLeads(client, now),
    listComptes(client, now),
    listRelances(client, now),
  ]);
  const actions = sortActions(actionsRaw.map(toActionView));
  const withAction = new Set(actions.map((a) => a.compte_id).filter(Boolean));
  return {
    actions,
    leads: leads.filter((l) => l.recu_at && now.getTime() - l.recu_at.getTime() < 3_600_000),
    comptesA: sortByScore(comptes.filter((c) => c.score?.classe === "A" && ["nouveau", "qualifie", "offre_envoyee"].includes(c.statut))).slice(0, 10),
    relances: relances.filter((r) => r.plan.action && !r.plan.exclu && !withAction.has(r.compte.id)),
  };
}
