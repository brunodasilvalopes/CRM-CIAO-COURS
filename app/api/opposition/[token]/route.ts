import { db } from "@/lib/clickhouse";
import { oppositionGet, oppositionPost } from "@/lib/agents/http";

export const dynamic = "force-dynamic";

/** GET : page de confirmation (n'écrit rien). POST : enregistre l'opposition (nouvelle version du contact). */
export async function GET(_req: Request, ctx: RouteContext<"/api/opposition/[token]">) {
  const { token } = await ctx.params;
  return oppositionGet(token);
}

export async function POST(_req: Request, ctx: RouteContext<"/api/opposition/[token]">) {
  const { token } = await ctx.params;
  return oppositionPost(token, db());
}
