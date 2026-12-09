/**
 * État des services pour /api/health : « ok », « absent » (non configuré) ou « erreur » (configuré mais
 * injoignable ou mal configuré). 200 sauf si un service configuré est en erreur (503).
 */
import type { DbClient } from "./clickhouse";

export type ServiceState = "ok" | "absent" | "erreur";
export type Health = { status: 200 | 503; body: { clickhouse: ServiceState; langfuse: ServiceState } };
type Env = Record<string, string | undefined>;
type Deps = { getClient: (env: Env) => DbClient | null; fetch: (url: string, init?: RequestInit) => Promise<Response> };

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

async function checkClickhouse(env: Env, deps: Deps): Promise<ServiceState> {
  if (!env.CLICKHOUSE_URL) return "absent";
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

async function checkLangfuse(env: Env, deps: Deps): Promise<ServiceState> {
  const pub = env.LANGFUSE_PUBLIC_KEY;
  const sec = env.LANGFUSE_SECRET_KEY;
  if (!pub && !sec) return "absent";
  if (!pub || !sec) return "erreur";
  const base = (env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com").replace(/\/+$/, "");
  try {
    const res = await withTimeout(deps.fetch(`${base}/api/public/health`, { cache: "no-store" }));
    return res.ok ? "ok" : "erreur";
  } catch {
    return "erreur";
  }
}

export async function checkHealth(env: Env, deps: Deps): Promise<Health> {
  const [clickhouse, langfuse] = await Promise.all([checkClickhouse(env, deps), checkLangfuse(env, deps)]);
  const status = clickhouse === "erreur" || langfuse === "erreur" ? 503 : 200;
  return { status, body: { clickhouse, langfuse } };
}
