import { db } from "@/lib/clickhouse";
import { leadsPost } from "@/lib/agents/http";

export const dynamic = "force-dynamic";

/**
 * Lead entrant (formulaire public du site ou email collé dans /leads). Public : décision n° 39 (DECISIONS.md) ;
 * l'abus est borné par la qualité à l'entrée et par les budgets IA run/jour.
 */
export async function POST(req: Request) {
  return leadsPost(req, db());
}
