/** Écran /agents : runs des agents (agent_actions), modèle, coût, tokens, latence. */
import type { DbClient, Row } from "../db";
import { parsePayload } from "../agents/actions";
import { run } from "../queries";
import { toDate } from "../rules/dates";
import { num, str } from "./rows";

export type AgentRun = {
  id: string;
  agent: string;
  type: string;
  statut: string;
  titre: string;
  trace_id: string;
  created_at: Date | null;
  modele: string;
  tokens_in: number;
  tokens_out: number;
  cout_usd: number;
  /** Latence mesurée (ms) quand l'agent l'a enregistrée (analyste), sinon null. */
  duree_ms: number | null;
};

export function mapRun(r: Row): AgentRun {
  const p = parsePayload(r.payload);
  const d = Number(p.duree_ms);
  return {
    id: str(r.id),
    agent: str(r.agent),
    type: str(r.type),
    statut: str(r.statut),
    titre: str(p.titre),
    trace_id: str(r.trace_id),
    created_at: toDate(r.created_at),
    modele: str(r.modele),
    tokens_in: num(r.tokens_in),
    tokens_out: num(r.tokens_out),
    cout_usd: num(r.cout_usd),
    duree_ms: p.duree_ms !== undefined && Number.isFinite(d) && d >= 0 ? d : null,
  };
}

export type AgentStats = { agent: string; runs: number; cout_usd: number; tokens: number };

export function statsByAgent(runs: AgentRun[]): AgentStats[] {
  const m = new Map<string, AgentStats>();
  for (const r of runs) {
    const s = m.get(r.agent) ?? { agent: r.agent, runs: 0, cout_usd: 0, tokens: 0 };
    s.runs++;
    s.cout_usd += r.cout_usd;
    s.tokens += r.tokens_in + r.tokens_out;
    m.set(r.agent, s);
  }
  return [...m.values()].sort((a, b) => a.agent.localeCompare(b.agent));
}

export async function listRuns(client: DbClient): Promise<AgentRun[]> {
  return (await run(client, "agent_runs")).map(mapRun);
}

/** Bilan d'un agent sur toute la base : propositions, décisions humaines, coût, dernier passage. */
export type AgentBilan = {
  agent: string;
  actions: number;
  enAttente: number;
  validees: number;
  rejetees: number;
  /** Part des propositions décidées que l'humain a validées (null si aucune décision). */
  tauxValidation: number | null;
  cout_usd: number;
  dernier: Date | null;
};

export function bilanAgents(rows: Row[]): Map<string, AgentBilan> {
  const m = new Map<string, AgentBilan>();
  for (const r of rows) {
    const agent = str(r.agent);
    const b = m.get(agent) ?? { agent, actions: 0, enAttente: 0, validees: 0, rejetees: 0, tauxValidation: null, cout_usd: 0, dernier: null };
    b.actions++;
    const statut = str(r.statut);
    if (statut === "proposee") b.enAttente++;
    else if (statut === "validee" || statut === "envoyee") b.validees++;
    else if (statut === "rejetee") b.rejetees++;
    b.cout_usd += num(r.cout_usd);
    const d = toDate(r.created_at);
    if (d && (!b.dernier || d > b.dernier)) b.dernier = d;
    m.set(agent, b);
  }
  for (const b of m.values()) {
    const decidees = b.validees + b.rejetees;
    b.tauxValidation = decidees ? b.validees / decidees : null;
  }
  return m;
}

export async function loadBilan(client: DbClient): Promise<Map<string, AgentBilan>> {
  return bilanAgents(await run(client, "agent_bilan"));
}
