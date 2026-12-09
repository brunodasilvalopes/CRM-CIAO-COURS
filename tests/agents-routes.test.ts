import { afterEach, describe, expect, it, vi } from "vitest";

// Les vrais fichiers de route, avec auth() sans session et sans CLICKHOUSE_URL (db() = null).
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

afterEach(() => vi.unstubAllEnvs());

describe("fichiers app/api (branchement réel)", () => {
  it("GET /api/cron/ops sans CRON_SECRET → 401, même avec « Bearer undefined »", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const { GET } = await import("@/app/api/cron/ops/route");
    expect((await GET(new Request("http://x/api/cron/ops"))).status).toBe(401);
    expect((await GET(new Request("http://x/api/cron/ops", { headers: { authorization: "Bearer undefined" } }))).status).toBe(401);
  });

  it.each(["valider", "rejeter"] as const)("POST /api/actions/[id]/%s sans session → 401", async (d) => {
    const mod = d === "valider" ? await import("@/app/api/actions/[id]/valider/route") : await import("@/app/api/actions/[id]/rejeter/route");
    const res = await mod.POST(new Request("http://x", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: "11111111-2222-4333-8444-555555555555" }) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "Connexion requise." });
  });

  it("POST /api/leads sans base → 503 JSON explicite", async () => {
    vi.stubEnv("CLICKHOUSE_URL", "");
    const { POST } = await import("@/app/api/leads/route");
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ email: "a@salle.example.com", message: "Bonjour" }) }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/Base non configurée/);
  });

  it("GET /api/opposition/[token] falsifié → 400", async () => {
    const { GET } = await import("@/app/api/opposition/[token]/route");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ token: "faux.jeton" }) });
    expect(res.status).toBe(400);
  });
});
