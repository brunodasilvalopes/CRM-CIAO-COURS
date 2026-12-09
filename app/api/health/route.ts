import { getClient } from "@/lib/db";
import { checkHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

/** {database} : ok | absent | erreur. 503 si la base configurée est en erreur. */
export async function GET() {
  const { status, body } = await checkHealth(process.env, { getClient: (env) => getClient(env) });
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
