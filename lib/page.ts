import { redirect } from "next/navigation";
import { auth } from "./auth";
import { db } from "./clickhouse";
import { can, canSee, type Permission, type Role } from "./roles";

/** Contexte d'une page de l'app : session (sinon /login), droit d'accès à l'écran, client (null = base non configurée). */
export async function pageContext(pathname: string) {
  const session = await auth();
  const role = session?.user?.role as Role | undefined;
  if (!session?.user || !role) redirect("/login");
  return {
    session,
    role,
    allowed: canSee(role, pathname),
    can: (p: Permission) => can(role, p),
    client: db(),
    now: new Date(),
  };
}

/** Valeur simple d'un searchParam (première si plusieurs). */
export function sp(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}
