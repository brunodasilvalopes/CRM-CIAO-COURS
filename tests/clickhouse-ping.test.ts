/**
 * ping() doit prouver que l'identifiant, le mot de passe et la base sont bons, pas seulement que le
 * serveur répond. Le faux serveur ci-dessous imite ClickHouse : /ping répond « Ok. » sans rien vérifier
 * (comme le vrai), les requêtes vérifient l'authentification et la base.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getClient } from "@/lib/clickhouse";
import { checkHealth } from "@/lib/health";

const GOOD_AUTH = "Basic " + Buffer.from("default:bonmotdepasse").toString("base64");
let server: Server;
let url = "";
const seen: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    seen.push(u.pathname);
    req.resume();
    req.on("end", () => {
      if (u.pathname === "/ping") {
        res.writeHead(200).end("Ok.\n");
        return;
      }
      if (req.headers.authorization !== GOOD_AUTH) {
        res.writeHead(516, { "X-ClickHouse-Exception-Code": "516" }).end("Code: 516. DB::Exception: default: Authentication failed. (AUTHENTICATION_FAILED)\n");
        return;
      }
      if (u.searchParams.get("database") !== "ciao_pro") {
        res.writeHead(404, { "X-ClickHouse-Exception-Code": "81" }).end("Code: 81. DB::Exception: Database inconnue does not exist. (UNKNOWN_DATABASE)\n");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/x-ndjson" }).end('{"ok":1}\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

async function pingWith(env: Record<string, string>) {
  const client = getClient({ CLICKHOUSE_URL: url, ...env })!;
  try {
    return await client.ping().catch(() => false);
  } finally {
    await client.close();
  }
}

describe("ping() sur un serveur qui imite ClickHouse", () => {
  it("bons identifiants et bonne base : true, par une vraie requête (pas /ping)", async () => {
    seen.length = 0;
    expect(await pingWith({ CLICKHOUSE_USER: "default", CLICKHOUSE_PASSWORD: "bonmotdepasse", CLICKHOUSE_DATABASE: "ciao_pro" })).toBe(true);
    expect(seen).not.toContain("/ping");
  });

  it("mauvais mot de passe : false", async () => {
    expect(await pingWith({ CLICKHOUSE_USER: "default", CLICKHOUSE_PASSWORD: "faux", CLICKHOUSE_DATABASE: "ciao_pro" })).toBe(false);
  });

  it("base inexistante : false", async () => {
    expect(await pingWith({ CLICKHOUSE_USER: "default", CLICKHOUSE_PASSWORD: "bonmotdepasse", CLICKHOUSE_DATABASE: "inconnue" })).toBe(false);
  });

  it("/api/health avec un mauvais mot de passe : clickhouse erreur, 503", async () => {
    const r = await checkHealth(
      { CLICKHOUSE_URL: url, CLICKHOUSE_USER: "default", CLICKHOUSE_PASSWORD: "faux" },
      { getClient, fetch: async () => new Response("") },
    );
    expect(r).toEqual({ status: 503, body: { clickhouse: "erreur", langfuse: "absent" } });
  });

  it("/api/health avec les bons identifiants : clickhouse ok, 200", async () => {
    const r = await checkHealth(
      { CLICKHOUSE_URL: url, CLICKHOUSE_USER: "default", CLICKHOUSE_PASSWORD: "bonmotdepasse" },
      { getClient, fetch: async () => new Response("") },
    );
    expect(r).toEqual({ status: 200, body: { clickhouse: "ok", langfuse: "absent" } });
  });
});
