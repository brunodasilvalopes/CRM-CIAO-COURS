/**
 * Utilisateurs de l'équipe : TEAM_USERS_JSON (mots de passe bcrypt, générés par `pnpm user:add`).
 * Sans TEAM_USERS_JSON et hors production : 4 utilisateurs de démo fictifs (mot de passe « demo »).
 * En production sans TEAM_USERS_JSON : aucun utilisateur, la connexion est refusée avec un message clair.
 */
import bcrypt from "bcryptjs";
import { z } from "zod";
import { ROLES, type Role } from "./roles";

/** bcrypt("demo", 10) — utilisateurs de démo, jamais utilisés en production. */
export const DEMO_PASSWORD_HASH = "$2b$10$3x9tvl2LCQGLyrQnmDQZguZYhbCW0MLvgLUQYmxRg4MDrBZf9mmGK";

export type TeamUser = { email: string; name: string; role: Role; passwordHash: string };
export type PublicUser = Omit<TeamUser, "passwordHash">;

const userSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  name: z.string().trim().min(1),
  role: z.enum(ROLES),
  passwordHash: z.string().regex(/^\$2[aby]\$\d{2}\$.{53}$/, "hash bcrypt attendu"),
});

const DEMO_USERS: TeamUser[] = ROLES.map((role) => ({
  email: `${role}@example.com`,
  name: `Démo ${role}`,
  role,
  passwordHash: DEMO_PASSWORD_HASH,
}));

type Env = Record<string, string | undefined>;

export function loadUsers(env: Env = process.env): { users: TeamUser[]; demo: boolean; error?: string } {
  const raw = env.TEAM_USERS_JSON?.trim();
  if (!raw) {
    if (env.NODE_ENV === "production") {
      return { users: [], demo: false, error: "Aucun utilisateur configuré : renseignez TEAM_USERS_JSON (pnpm user:add)." };
    }
    return { users: DEMO_USERS, demo: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { users: [], demo: false, error: "TEAM_USERS_JSON n'est pas un JSON valide." };
  }
  const r = z.array(userSchema).min(1).safeParse(parsed);
  if (!r.success) {
    return { users: [], demo: false, error: `TEAM_USERS_JSON invalide : ${r.error.issues[0]?.message ?? "format"}` };
  }
  return { users: r.data, demo: false };
}

export async function verifyCredentials(email: string, password: string, users: TeamUser[]): Promise<PublicUser | null> {
  const e = email.trim().toLowerCase();
  if (!e || !password) return null;
  const u = users.find((x) => x.email === e);
  if (!u) return null;
  if (!(await bcrypt.compare(password, u.passwordHash))) return null;
  return { email: u.email, name: u.name, role: u.role };
}
