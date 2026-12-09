import { auth } from "@/lib/auth";
import { db } from "@/lib/clickhouse";
import { decisionPost } from "@/lib/agents/http";

export const dynamic = "force-dynamic";

/** Décision humaine sur une action d'agent : session obligatoire (401), rôle commercial/ops/admin (403). */
export async function POST(req: Request, ctx: RouteContext<"/api/actions/[id]/rejeter">) {
  const { id } = await ctx.params;
  return decisionPost(req, id, "rejeter", await auth(), db());
}
