import { db } from "@/lib/db";
import { cronProspectionGet } from "@/lib/agents/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Cron Vercel (jours ouvrés, matin) : Authorization: Bearer CRON_SECRET obligatoire ; 401 si CRON_SECRET est vide. */
export async function GET(req: Request) {
  return cronProspectionGet(req, db());
}
