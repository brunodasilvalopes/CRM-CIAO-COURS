import { describe, expect, it } from "vitest";
import { checkHealth } from "@/lib/health";
import { FakeClient } from "./helpers/fake-client";

const URL = "postgres://u:p@db.example.com:6543/postgres";

describe("checkHealth", () => {
  it("base non configurée : absent, 200", async () => {
    expect(await checkHealth({}, { getClient: () => null })).toEqual({ status: 200, body: { database: "absent" } });
  });

  it("base configurée et joignable : ok, 200", async () => {
    const client = new FakeClient();
    expect(await checkHealth({ DATABASE_URL: URL }, { getClient: () => client })).toEqual({ status: 200, body: { database: "ok" } });
  });

  it("ping en échec : erreur, 503", async () => {
    const client = new FakeClient();
    client.pingResult = false;
    expect(await checkHealth({ DATABASE_URL: URL }, { getClient: () => client })).toEqual({ status: 503, body: { database: "erreur" } });
  });

  it("ping qui lève une exception ou client introuvable : erreur, jamais d'exception", async () => {
    const client = new FakeClient();
    client.ping = async () => {
      throw new Error("boom");
    };
    expect((await checkHealth({ DATABASE_URL: URL }, { getClient: () => client })).body.database).toBe("erreur");
    expect((await checkHealth({ DATABASE_URL: URL }, { getClient: () => null })).body.database).toBe("erreur");
  });
});
