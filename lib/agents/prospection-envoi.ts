/**
 * Règles d'envoi de l'agent prospection, utilisées par la décision humaine (lib/agents/actions.ts) :
 * mode test (tout part vers une boîte de test tant que Ciao et le prof n'ont pas donné leur accord),
 * limite d'envois par jour, prochaine étape de la séquence.
 */
import type { Params } from "../params";
import { addDays, parisDateToInstant, parisDay } from "../rules/dates";

type Env = Record<string, string | undefined>;

export const PROSPECTION_EMAIL_TYPES = ["email_prospection", "relance_prospection"] as const;

/** Vrai sauf si PROSPECTION_TEST_MODE vaut explicitement « false ». */
export function prospectionTestMode(env: Env = process.env): boolean {
  return (env.PROSPECTION_TEST_MODE ?? "true").trim().toLowerCase() !== "false";
}

export const TEST_EMAIL_MISSING =
  "Mode test de la prospection actif mais PROSPECTION_TEST_EMAIL est vide ou invalide : renseignez la boîte de test (rien n'a été envoyé).";

/** Email réécrit pour la boîte de test : [TEST] dans l'objet, vrai destinataire rappelé en tête du message. */
export function toTestEmail<E extends { to: string; subject: string; text: string }>(e: E, testBox: string): E {
  return { ...e, to: testBox, subject: `[TEST] ${e.subject}`, text: `[TEST — destinataire réel : ${e.to}]\n\n${e.text}` };
}

/** Prochaine étape après l'envoi (écrite dans l'activité) : relance à J+relance, puis appel à J+appel. */
export function nextStep(type: string, params: Params, now: Date): { action: string; at: Date | null } {
  const v = params.values;
  if (type === "email_prospection") {
    return { action: "Relance prospection si pas de réponse", at: parisDateToInstant(addDays(parisDay(now), v.prospection_relance_jours), now) };
  }
  return {
    action: "Appel prospection si pas de réponse",
    at: parisDateToInstant(addDays(parisDay(now), Math.max(1, v.prospection_appel_jours - v.prospection_relance_jours)), now),
  };
}
