import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { DEMO_PASSWORD_HASH, loadUsers, verifyCredentials } from "@/lib/users";
import { NAV_ITEMS, can, homeFor, navFor, requireRole } from "@/lib/roles";
import { buildUserLine, runUserAdd } from "@/scripts/user-add";

describe("loadUsers", () => {
  it("dev sans TEAM_USERS_JSON : 4 utilisateurs de démo, un par rôle", () => {
    const r = loadUsers({ NODE_ENV: "development" });
    expect(r.users.map((u) => u.role).sort()).toEqual(["admin", "commercial", "direction", "ops"]);
    expect(r.demo).toBe(true);
    for (const u of r.users) expect(u.email).toMatch(/@example\.com$/);
  });

  it("le hash de démo correspond au mot de passe « demo »", () => {
    expect(bcrypt.compareSync("demo", DEMO_PASSWORD_HASH)).toBe(true);
  });

  it("production sans TEAM_USERS_JSON : aucun utilisateur, erreur claire", () => {
    const r = loadUsers({ NODE_ENV: "production" });
    expect(r.users).toHaveLength(0);
    expect(r.error).toMatch(/TEAM_USERS_JSON/);
  });

  it("TEAM_USERS_JSON valide", () => {
    const json = JSON.stringify([{ email: "A@Example.com", name: "A", role: "ops", passwordHash: DEMO_PASSWORD_HASH }]);
    const r = loadUsers({ NODE_ENV: "production", TEAM_USERS_JSON: json });
    expect(r.users).toEqual([{ email: "a@example.com", name: "A", role: "ops", passwordHash: DEMO_PASSWORD_HASH }]);
    expect(r.demo).toBe(false);
  });

  it("TEAM_USERS_JSON invalide (rôle inconnu, JSON cassé) : aucun utilisateur, même en dev", () => {
    expect(loadUsers({ NODE_ENV: "development", TEAM_USERS_JSON: "[{" }).users).toHaveLength(0);
    const bad = JSON.stringify([{ email: "a@example.com", name: "A", role: "chef", passwordHash: "x" }]);
    const r = loadUsers({ NODE_ENV: "development", TEAM_USERS_JSON: bad });
    expect(r.users).toHaveLength(0);
    expect(r.error).toMatch(/TEAM_USERS_JSON/);
  });
});

describe("verifyCredentials", () => {
  const { users } = loadUsers({ NODE_ENV: "development" });
  it("bon mot de passe → utilisateur sans hash", async () => {
    const u = await verifyCredentials("Commercial@Example.com ", "demo", users);
    expect(u).toEqual({ email: "commercial@example.com", name: expect.any(String), role: "commercial" });
  });
  it("mauvais mot de passe ou inconnu → null", async () => {
    expect(await verifyCredentials("commercial@example.com", "x", users)).toBeNull();
    expect(await verifyCredentials("inconnu@example.com", "demo", users)).toBeNull();
    expect(await verifyCredentials("", "", users)).toBeNull();
  });
});

describe("rôles", () => {
  it("accueil par rôle", () => {
    expect(homeFor("commercial")).toBe("/aujourdhui");
    expect(homeFor("ops")).toBe("/relances");
    expect(homeFor("direction")).toBe("/dashboard");
    expect(homeFor("admin")).toBe("/parametres");
  });
  it("10 entrées de menu ; ops ne voit pas /parametres, admin voit tout", () => {
    expect(NAV_ITEMS).toHaveLength(10);
    expect(navFor("ops").map((i) => i.href)).not.toContain("/parametres");
    expect(navFor("admin")).toHaveLength(10);
    for (const r of ["commercial", "ops", "direction", "admin"] as const) {
      expect(navFor(r).map((i) => i.href)).toContain(homeFor(r));
    }
  });
  it("can / requireRole", () => {
    expect(can("ops", "parametres:modifier")).toBe(false);
    expect(can("admin", "parametres:modifier")).toBe(true);
    expect(requireRole(null, ["admin"])).toEqual({ ok: false, status: 401 });
    expect(requireRole({ user: { role: "ops" } }, ["admin"])).toEqual({ ok: false, status: 403 });
    expect(requireRole({ user: { role: "admin" } }, ["admin"])).toEqual({ ok: true, role: "admin" });
    expect(requireRole({ user: { role: "pirate" } }, ["admin"])).toEqual({ ok: false, status: 403 });
  });
});

describe("user:add", () => {
  it("buildUserLine : hash vérifiable par bcrypt.compare", async () => {
    const line = await buildUserLine({ email: "Nouveau@Example.com", role: "ops", password: "un-mot-de-passe-long" });
    expect(line.email).toBe("nouveau@example.com");
    expect(line.name).toBe("nouveau");
    expect(await bcrypt.compare("un-mot-de-passe-long", line.passwordHash)).toBe(true);
    expect(loadUsers({ NODE_ENV: "production", TEAM_USERS_JSON: JSON.stringify([line]) }).users).toHaveLength(1);
  });

  it("refuse rôle inconnu, email invalide, mot de passe court", async () => {
    await expect(buildUserLine({ email: "a@example.com", role: "chef", password: "un-mot-de-passe-long" })).rejects.toThrow(/rôle/);
    await expect(buildUserLine({ email: "a@", role: "ops", password: "un-mot-de-passe-long" })).rejects.toThrow(/email/);
    await expect(buildUserLine({ email: "a@example.com", role: "ops", password: "court" })).rejects.toThrow(/8/);
  });

  it("runUserAdd : arguments manquants → code 1 ; sinon ligne JSON affichée", async () => {
    const errs: string[] = [];
    expect(await runUserAdd([], { log: () => {}, error: (m) => errs.push(m), readPassword: async () => "x" })).toBe(1);
    expect(errs.join()).toMatch(/Usage/);
    const logs: string[] = [];
    const code = await runUserAdd(["b@example.com", "admin"], {
      log: (m) => logs.push(m),
      error: () => {},
      readPassword: async () => "mot-de-passe-solide",
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(logs.find((l) => l.startsWith("{"))!);
    expect(parsed.role).toBe("admin");
  });
});
