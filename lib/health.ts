/**
 * État de la base pour /api/health : « ok », « absent » (non configurée) ou « erreur » (configurée mais
 * injoignable ou mal configurée). 200 sauf si la base configurée est en erreur (503).
 */
import type { DbClient } from "./db";

export type ServiceState = "ok" | "absent" | "erreur";
export type Health = { status: 200 | 503; body: { database: ServiceState } };
type Env = Record<string, string | undefined>;
type Deps = { getClient: (env: Env) => DbClient | null };

const TIMEOUT_MS = 5_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("délai dépassé")), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function checkDatabase(env: Env, deps: Deps): Promise<ServiceState> {
  if (!env.DATABASE_URL) return "absent";
  let client: DbClient | null = null;
  try {
    client = deps.getClient(env);
    if (!client) return "erreur";
    return (await withTimeout(client.ping())) ? "ok" : "erreur";
  } catch {
    return "erreur";
  } finally {
    await client?.close().catch(() => {});
  }
}

export async function checkHealth(env: Env, deps: Deps): Promise<Health> {
  const database = await checkDatabase(env, deps);
  return { status: database === "erreur" ? 503 : 200, body: { database } };
}
