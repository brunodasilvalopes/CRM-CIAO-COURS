import { AGENT_BY_KEY } from "@/lib/agents/catalog";

/** Pastille d'un agent, à sa couleur de goût Ciao Energy. */
export function AgentBadge({ agent }: { agent: string }) {
  const a = AGENT_BY_KEY[agent];
  if (!a) return <span className="text-xs text-muted-foreground">agent {agent}</span>;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-heading text-[0.7rem] leading-none font-black uppercase italic"
      style={{ backgroundColor: a.fonce, color: "#fff" }}
    >
      <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: a.clair }} />
      Agent {a.nom}
    </span>
  );
}
