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
