"use server";

/**
 * Server actions minces : auth() puis la logique testable de lib/data/comptes.ts (qui contrôle le rôle).
 */
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { formToObject, toActionState, type ActionState } from "@/lib/action-state";
import { db } from "@/lib/clickhouse";
import { handleLead } from "@/lib/agents/revenue";
import { can, isRole } from "@/lib/roles";
import {
  addActivite,
  addCommande,
  addReleve,
  assignLead,
  changeStatut,
  createCompte,
  markLivree,
  saveParams,
  type SessionLike,
  type WriteResult,
} from "@/lib/data/comptes";

async function runWrite(
  fn: (session: SessionLike, input: unknown, client: ReturnType<typeof db>) => Promise<WriteResult>,
  fd: FormData,
  paths: string[],
): Promise<ActionState> {
  try {
    const r = await fn(await auth(), formToObject(fd), db());
    if (r.ok) for (const p of paths) revalidatePath(p);
    return toActionState(r);
  } catch (e) {
    console.error("Action CRM en échec :", e instanceof Error ? e.message : e);
    return { ok: false, message: "Erreur de la base : l'opération n'a pas été enregistrée. Réessayez.", at: Date.now() };
  }
}

const comptePaths = (fd: FormData) => {
  const id = fd.get("compte_id");
  return ["/comptes", "/pipeline", "/relances", ...(typeof id === "string" && id ? [`/comptes/${id}`] : [])];
};

export async function createCompteAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(createCompte, fd, ["/comptes", "/pipeline"]);
}
export async function addCommandeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(addCommande, fd, comptePaths(fd));
}
export async function markLivreeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(markLivree, fd, comptePaths(fd));
}
export async function addReleveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(addReleve, fd, comptePaths(fd));
}
export async function addActiviteAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(addActivite, fd, comptePaths(fd));
}
export async function changeStatutAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(changeStatut, fd, comptePaths(fd));
}
export async function saveParamsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(saveParams, fd, ["/parametres", "/relances", "/comptes"]);
}
export async function assignLeadAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return runWrite(assignLead, fd, ["/leads"]);
}

/** Variante pour le Kanban (appel direct depuis le client, sans formulaire). */
export async function moveCompteAction(compteId: string, statut: string, raison: string | null): Promise<ActionState> {
  const fd = new FormData();
  fd.set("compte_id", compteId);
  fd.set("statut", statut);
  if (raison) fd.set("raison_perte", raison);
  return runWrite(changeStatut, fd, comptePaths(fd));
}

/**
 * Email collé dans /leads → agent revenue (session et droit `leads:attribuer` exigés ici ; le formulaire public
 * passe par POST /api/leads).
 */
export async function pasteLeadAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await auth();
  if (!session?.user) return { ok: false, message: "Connexion requise.", at: Date.now() };
  if (!isRole(session.user.role) || !can(session.user.role, "leads:attribuer")) {
    return { ok: false, message: "Action non autorisée pour votre rôle.", at: Date.now() };
  }
  try {
    const r = await handleLead({ ...formToObject(fd), canal: "email" }, db());
    if (!r.ok) return { ok: false, message: r.error, at: Date.now() };
    for (const p of ["/leads", "/aujourdhui", "/comptes"]) revalidatePath(p);
    return { ok: true, message: r.message, at: Date.now() };
  } catch (e) {
    console.error("Lead collé en échec :", e instanceof Error ? e.message : e);
    return { ok: false, message: "Erreur de la base : le lead n'a pas été enregistré. Réessayez.", at: Date.now() };
  }
}
