import { describe, expect, it } from "vitest";
import { checkHealth } from "@/lib/health";
import { FakeClient } from "./helpers/fake-client";

describe("checkHealth", () => {
  it("rien de configuré : absent / absent, 200", async () => {
    expect(await checkHealth({}, { getClient: () => null, fetch: async () => new Response("") })).toEqual({
      status: 200,
      body: { clickhouse: "absent", langfuse: "absent" },
    });
  });

  it("ClickHouse configuré et joignable, Langfuse ok", async () => {
    const client = new FakeClient();
    const urls: string[] = [];
    const r = await checkHealth(
      { CLICKHOUSE_URL: "https://ch.example.com", LANGFUSE_PUBLIC_KEY: "p", LANGFUSE_SECRET_KEY: "s", LANGFUSE_BASE_URL: "https://lf.example.com/" },
      { getClient: () => client, fetch: async (u) => (urls.push(String(u)), new Response("{}", { status: 200 })) },
    );
    expect(r).toEqual({ status: 200, body: { clickhouse: "ok", langfuse: "ok" } });
    expect(urls[0]).toBe("https://lf.example.com/api/public/health");
  });

  it("service configuré en erreur : 503", async () => {
    const client = new FakeClient();
    client.pingResult = false;
    const r = await checkHealth({ CLICKHOUSE_URL: "https://ch.example.com" }, { getClient: () => client, fetch: async () => new Response("") });
    expect(r).toEqual({ status: 503, body: { clickhouse: "erreur", langfuse: "absent" } });
  });

  it("ping qui lève une exception ou Langfuse 500 : erreur, jamais d'exception", async () => {
    const client = new FakeClient();
    client.ping = async () => {
      throw new Error("ECONNREFUSED");
    };
    const r = await checkHealth(
      { CLICKHOUSE_URL: "x", LANGFUSE_PUBLIC_KEY: "p", LANGFUSE_SECRET_KEY: "s" },
      { getClient: () => client, fetch: async () => new Response("", { status: 500 }) },
    );
    expect(r).toEqual({ status: 503, body: { clickhouse: "erreur", langfuse: "erreur" } });
  });

  it("Langfuse à moitié configuré (clé publique seule) : erreur", async () => {
    const r = await checkHealth({ LANGFUSE_PUBLIC_KEY: "p" }, { getClient: () => null, fetch: async () => new Response("") });
    expect(r.body.langfuse).toBe("erreur");
  });

  it("Langfuse sans LANGFUSE_BASE_URL : cloud.langfuse.com par défaut", async () => {
    const urls: string[] = [];
    await checkHealth(
      { LANGFUSE_PUBLIC_KEY: "p", LANGFUSE_SECRET_KEY: "s" },
      { getClient: () => null, fetch: async (u) => (urls.push(String(u)), new Response("{}")) },
    );
    expect(urls[0]).toBe("https://cloud.langfuse.com/api/public/health");
  });
});
