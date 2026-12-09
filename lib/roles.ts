/** Rôles, navigation par rôle et contrôle d'accès côté serveur. */
export const ROLES = ["commercial", "ops", "direction", "admin"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

export type NavItem = { href: string; label: string; roles: readonly Role[] };

const ALL = ROLES;
/** Les 10 entrées du menu (le 11e écran, /comptes/[id], s'ouvre depuis /comptes). */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/aujourdhui", label: "Aujourd'hui", roles: ["commercial", "ops", "admin"] },
  { href: "/pipeline", label: "Pipeline", roles: ["commercial", "direction", "admin"] },
  { href: "/comptes", label: "Comptes", roles: ALL },
  { href: "/relances", label: "Relances", roles: ["ops", "commercial", "admin"] },
  { href: "/releve", label: "Relevé", roles: ["ops", "commercial", "admin"] },
  { href: "/leads", label: "Leads", roles: ["commercial", "admin", "direction"] },
  { href: "/dashboard", label: "Tableau de bord", roles: ALL },
  { href: "/analyste", label: "Analyste", roles: ALL },
  { href: "/agents", label: "Agents", roles: ["admin", "direction", "ops"] },
  { href: "/parametres", label: "Paramètres", roles: ["admin", "direction"] },
];

const HOME: Record<Role, string> = {
  commercial: "/aujourdhui",
  ops: "/relances",
  direction: "/dashboard",
  admin: "/parametres",
};

export function homeFor(role: Role): string {
  return HOME[role];
}

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((i) => i.roles.includes(role));
}

/**
 * Accès à un écran (contrôle côté serveur, en plus du menu) : mêmes rôles que l'entrée de menu ;
 * une sous-page (/comptes/[id]) suit sa page parente. Écran inconnu = refusé.
 */
export function canSee(role: Role, pathname: string): boolean {
  const item = NAV_ITEMS.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  return !!item && item.roles.includes(role);
}

/** Actions sensibles et rôles autorisés (enrichi à chaque jalon). */
const PERMISSIONS = {
  "parametres:modifier": ["admin"],
  "actions:decider": ["commercial", "ops", "admin"],
  "comptes:ecrire": ["commercial", "ops", "admin"],
  "comptes:perdu": ["commercial", "admin"],
  "leads:attribuer": ["commercial", "admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, action: Permission): boolean {
  return (PERMISSIONS[action] as readonly Role[]).includes(role);
}

type SessionLike = { user?: { role?: unknown } | null } | null | undefined;

/** 401 sans session, 403 si le rôle n'est pas dans la liste. */
export function requireRole(
  session: SessionLike,
  roles: readonly Role[],
): { ok: true; role: Role } | { ok: false; status: 401 | 403 } {
  if (!session?.user) return { ok: false, status: 401 };
  const role = session.user.role;
  if (!isRole(role) || !roles.includes(role)) return { ok: false, status: 403 };
  return { ok: true, role };
}
