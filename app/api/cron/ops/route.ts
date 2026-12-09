import { db } from "@/lib/clickhouse";
import { cronOpsGet } from "@/lib/agents/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Cron Vercel (8 h Paris) : Authorization: Bearer CRON_SECRET obligatoire ; 401 si CRON_SECRET est vide. */
export async function GET(req: Request) {
  return cronOpsGet(req, db());
}
