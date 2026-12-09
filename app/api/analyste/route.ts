import { auth } from "@/lib/auth";
import { db, dbReadonly } from "@/lib/clickhouse";
import { analystePost } from "@/lib/agents/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Question à l'agent analyste : session obligatoire (401), tout rôle connecté. Lecture par l'utilisateur `analyste`. */
export async function POST(req: Request) {
  return analystePost(req, await auth(), { client: db(), readonly: dbReadonly() });
}
