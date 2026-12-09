import { getClient } from "@/lib/clickhouse";
import { checkHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

/** {clickhouse, langfuse} : ok | absent | erreur. 503 si un service configuré est en erreur. */
export async function GET() {
  const { status, body } = await checkHealth(process.env, {
    getClient: (env) => getClient(env),
    fetch: (url, init) => fetch(url, init),
  });
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
