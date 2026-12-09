import type { WriteResult } from "./data/comptes";

/** État renvoyé par une server action au formulaire (at : horodatage pour réinitialiser le formulaire). */
export type ActionState = { ok: boolean; message: string; at: number; id?: string } | null;

export function toActionState(r: WriteResult): ActionState {
  return r.ok ? { ok: true, message: r.message, at: Date.now(), id: r.id } : { ok: false, message: r.error, at: Date.now() };
}

/** FormData → objet simple (la dernière valeur gagne ; les fichiers sont ignorés). */
export function formToObject(fd: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) o[k] = v;
  return o;
}
