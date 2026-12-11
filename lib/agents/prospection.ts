/**
 * Agent prospection : il écrit EN PREMIER aux salles de la base (scripts/import-salles.ts).
 * (code) choisit les comptes `nouveau` avec un email direct, triés par score : un envoi par adresse, au plus
 * `prospection_max_jour` par jour, un seul email au siège pour une chaîne à achats centralisés ; exclut opposés,
 * mineurs et exclusivités ; budget → (LLM) premier email de 120 mots, angle selon le type de salle →
 * (code) garde anti-prix, offre {{OFFRE_PRO}}, signature → agent_actions `email_prospection` en `proposee`.
 * Suite (code seul, sans LLM) : relance à J+`prospection_relance_jours`, appel à J+`prospection_appel_jours`,
 * arrêtées dès que la salle répond (lead rattaché), change de statut ou s'oppose.
 * Rien n'est envoyé ici : l'envoi suit un « Valider » humain (et part vers la boîte de test en mode test).
 */
import { z } from "zod";
import type { DbClient, Row } from "../db";
import { mapCompte, mapContact, str, type CompteRow, type ContactRow } from "../data/rows";
import { getParams } from "../params";
import { run } from "../queries";
import { calendarDaysBetween, parisDay, toDate } from "../rules/dates";
import { detectExclusion } from "../rules/exclusions";
import { normalizeText } from "../rules/quality";
import { createAction, createAlerte, parsePayload, spentToday, type LlmUsage } from "./actions";
import { checkBudget, prospectionViolations, wordCount } from "./guards";
import { estimateRequestCost, failedCallUsage, getLlm, LLM_MISSING, modelFast, type Llm } from "./llm";
import { PROSPECTION_SYSTEM } from "./prompts";
import { prospectionTestMode } from "./prospection-envoi";
import { offreProText } from "./revenue";

type Env = Record<string, string | undefined>;

export const prospectionOutputSchema = z.object({ objet: z.string(), corps: z.string() });
export type ProspectionOutput = z.infer<typeof prospectionOutputSchema>;

export const PROSPECTION_MAX_OUTPUT_TOKENS = 500;
export const PROSPECTION_MAX_WORDS = 120;

export type TypeSalle = "low_cost" | "milieu_de_gamme" | "premium" | "crossfit" | "independante";

export const ANGLES: Record<TypeSalle, string> = {
  low_cost: "le volume et la marge pour la salle",
  milieu_de_gamme: "une boisson qui plaît aux adhérents de 18–34 ans, simple à vendre à l'accueil",
  premium: "les ingrédients naturels",
  crossfit: "la performance",
  independante: "la simplicité : le gérant décide seul",
};

// ---------------------------------------------------------------------------
// Sélection (code)
// ---------------------------------------------------------------------------

export type SalleRow = {
  compte_id: string;
  ref: string;
  chaine: string | null;
  type_salle: TypeSalle;
  decideur: "siege" | "gerant";
  email: string | null;
  telephone: string | null;
  ville: string;
};

export function mapSalle(r: Row): SalleRow {
  const t = str(r.type_salle);
  return {
    compte_id: str(r.compte_id),
    ref: str(r.ref),
    chaine: r.chaine ? str(r.chaine) : null,
    type_salle: (t in ANGLES ? t : "milieu_de_gamme") as TypeSalle,
    decideur: str(r.decideur) === "siege" ? "siege" : "gerant",
    email: r.email ? str(r.email).toLowerCase() : null,
    telephone: r.telephone ? str(r.telephone) : null,
    ville: "",
  };
}

export type Candidat = { compte: CompteRow & { score: number }; salle: SalleRow; contacts: ContactRow[] };

/** Action passée de l'agent (pour : une adresse = un envoi, une chaîne centralisée = un email). */
export type PastProspection = { compte_id: string; type: string; statut: string; to: string | null; chaine: string | null; siege: boolean; created_at: Date | null; decided_at: Date | null };

export type Choix = { candidat: Candidat; contact: ContactRow; to: string; siege: boolean };
export type Ecart = { nom: string; raison: string };

const chainKey = (c: string | null) => (c ? normalizeText(c) : "");

/**
 * Choix du jour, déterministe : score décroissant, puis nom. Règles (dans cet ordre) : un compte déjà prospecté
 * est ignoré ; opposition (le contact choisi ou tous les contacts) ; exclusion (mineurs, exclusivité, pas de point
 * de vente) ; sans email direct ; adresse déjà écrite ; chaîne centralisée déjà écrite ; limite du jour.
 */
export function selectProspects(
  candidats: Candidat[],
  past: PastProspection[],
  opts: { maxJour: number; dejaAujourdhui: number; centralisees: string[] },
): { choisis: Choix[]; ecartes: Ecart[] } {
  const live = past.filter((p) => p.statut !== "erreur" && p.type === "email_prospection");
  const comptesFaits = new Set(live.map((p) => p.compte_id));
  const adresses = new Set(live.map((p) => p.to).filter((x): x is string => !!x));
  const chaines = new Set(live.filter((p) => p.siege).map((p) => chainKey(p.chaine)));
  const central = new Set(opts.centralisees.map(chainKey));
  let reste = Math.max(0, opts.maxJour - opts.dejaAujourdhui);
  const choisis: Choix[] = [];
  const ecartes: Ecart[] = [];
  const sorted = [...candidats].sort((a, b) => b.compte.score - a.compte.score || a.compte.nom.localeCompare(b.compte.nom, "fr"));
  for (const c of sorted) {
    const nom = c.compte.nom;
    if (comptesFaits.has(c.compte.id)) continue;
    const libres = c.contacts.filter((x) => !x.opposition);
    if (c.contacts.length > 0 && libres.length === 0) {
      ecartes.push({ nom, raison: "opposition à la prospection" });
      continue;
    }
    const excl = detectExclusion(c.compte);
    if (excl) {
      ecartes.push({ nom, raison: `exclu (${excl})` });
      continue;
    }
    const to = c.salle.email;
    const contact = to ? libres.find((x) => x.email?.toLowerCase() === to) : undefined;
    if (!to || !contact) {
      const opposedSameEmail = to && c.contacts.some((x) => x.opposition && x.email?.toLowerCase() === to);
      ecartes.push({ nom, raison: opposedSameEmail ? "opposition à la prospection" : "pas d'email direct" });
      continue;
    }
    if (adresses.has(to)) {
      ecartes.push({ nom, raison: "un email a déjà été écrit à cette adresse" });
      continue;
    }
    const siege = c.salle.decideur === "siege" || (!!c.salle.chaine && central.has(chainKey(c.salle.chaine)));
    if (siege && chaines.has(chainKey(c.salle.chaine))) {
      ecartes.push({ nom, raison: `chaîne à achats centralisés (${c.salle.chaine}) : un seul email au siège` });
      continue;
    }
    if (reste <= 0) {
      ecartes.push({ nom, raison: `limite de ${opts.maxJour} emails de prospection par jour atteinte` });
      continue;
    }
    choisis.push({ candidat: c, contact, to, siege });
    adresses.add(to);
    if (siege) chaines.add(chainKey(c.salle.chaine));
    reste--;
  }
  return { choisis, ecartes };
}

// ---------------------------------------------------------------------------
// Rédaction (LLM) et contrôle (code)
// ---------------------------------------------------------------------------

export type ProspectionContext = { nom: string; ville: string; type_salle: TypeSalle; prenom: string; siege: boolean; chaine: string | null };

export function buildProspectionPrompt(c: ProspectionContext): string {
  return [
    "Salle à contacter (valeurs choisies par le code, à ne pas modifier) :",
    `- nom de la salle : ${c.nom}`,
    `- ville : ${c.ville || "inconnue"}`,
    `- type de salle : ${c.type_salle}${c.chaine ? ` (enseigne ${c.chaine})` : ""}`,
    `- angle à développer : ${ANGLES[c.type_salle]}`,
    `- prénom du destinataire : ${c.prenom || "inconnu (commencez par « Bonjour, »)"}`,
    `- transmettre au siège : ${c.siege ? "oui (la chaîne achète de façon centralisée)" : "non"}`,
  ].join("\n");
}

export const SIGNATURE = "Bien sportivement,\nL'équipe Ciao Pro — Ciao Energy";

/** Offre seule sur sa ligne : majuscule et point final (sinon elle s'insère telle quelle dans la phrase de l'IA). */
export function offreEnPhrase(offre: string): string {
  return `${offre.charAt(0).toUpperCase()}${offre.slice(1)}.`;
}

/** Contrôle du texte de l'IA, puis offre et signature ajoutées par le code. */
export function checkProspectionMessage(out: ProspectionOutput, offre: string): { ok: true; objet: string; corps: string } | { ok: false; motifs: string[] } {
  const raw = `${out.objet}\n${out.corps}`;
  const motifs = prospectionViolations(raw.replaceAll("{{OFFRE_PRO}}", ""));
  if (!out.corps.includes("{{OFFRE_PRO}}")) motifs.push("offre {{OFFRE_PRO}} absente");
  if (wordCount(out.corps.replaceAll("{{OFFRE_PRO}}", "offre")) > PROSPECTION_MAX_WORDS) motifs.push(`plus de ${PROSPECTION_MAX_WORDS} mots`);
  if (!/\b(vous|votre|vos)\b/i.test(out.corps)) motifs.push("pas de vouvoiement");
  const tut = /(?<!\p{L})(tu|ton|ta|tes|toi)(?!\p{L})/iu.exec(out.corps);
  if (tut) motifs.push(`tutoiement (« ${out.corps.slice(Math.max(0, tut.index - 20), tut.index + 20).replace(/\s+/g, " ")} »)`);
  if (!out.objet.trim()) motifs.push("objet vide");
  const enPhrase = offreEnPhrase(offre);
  const filled = out.corps
    .trim()
    .replace(/(^|\n)[ \t]*\{\{OFFRE_PRO\}\}[ \t]*\.?[ \t]*(?=\n|$)/g, (_, debut: string) => `${debut}${enPhrase}`)
    // En fin de ligne, l'offre termine la phrase : point final.
    .replace(/\{\{OFFRE_PRO\}\}(?=[ \t]*(?:\n|$))/g, "{{OFFRE_PRO}}.")
    // Après une fin de phrase, l'offre commence une phrase : majuscule.
    .replace(/([.!?…][ \t]+)\{\{OFFRE_PRO\}\}/g, (_, fin: string) => `${fin}${offre.charAt(0).toUpperCase()}${offre.slice(1)}`)
    .replaceAll("{{OFFRE_PRO}}", offre);
  const corps = `${filled}\n\n${SIGNATURE}`;
  if (/\{\{[^}]*\}\}/.test(`${out.objet}\n${corps}`)) motifs.push("champ {{…}} inconnu");
  return motifs.length ? { ok: false, motifs } : { ok: true, objet: out.objet.trim(), corps };
}

/** Relance à J+5, écrite par le code (aucun appel à l'IA). */
export function relanceText(c: { prenom: string; nom: string; objet: string }): { objet: string; corps: string } {
  const bonjour = c.prenom ? `Bonjour ${c.prenom},` : "Bonjour,";
  return {
    objet: c.objet.startsWith("Re :") ? c.objet : `Re : ${c.objet}`,
    corps: [
      bonjour,
      "",
      `Je me permets de revenir vers vous au sujet de notre proposition pour ${c.nom} : un test gratuit de Ciao Energy, avec une dégustation sur place et un carton d'essai, sans engagement.`,
      "",
      "Seriez-vous d'accord pour en parler dix minutes au téléphone ? Une simple réponse à ce message suffit.",
      "",
      SIGNATURE,
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Suite de la séquence (code) : relance J+5, appel J+12
// ---------------------------------------------------------------------------

export type FollowUp = { compte_id: string; type: "relance_prospection" | "appel_prospection"; depuis: number };

/**
 * Pour chaque compte `contacte` dont le premier email est parti : relance après `relanceJours`, appel après
 * `appelJours` (une fois chacun). Rien si la salle a répondu (lead rattaché après l'envoi) ou si tous ses
 * contacts sont opposés.
 */
export function planFollowUps(
  comptesContactes: string[],
  past: PastProspection[],
  reponses: { compte_id: string; recu_at: Date }[],
  opposes: Set<string>,
  opts: { relanceJours: number; appelJours: number; now: Date },
): FollowUp[] {
  const out: FollowUp[] = [];
  for (const id of comptesContactes) {
    if (opposes.has(id)) continue;
    const mine = past.filter((p) => p.compte_id === id && p.statut !== "erreur");
    const premier = mine.find((p) => p.type === "email_prospection" && ["validee", "envoyee"].includes(p.statut) && p.decided_at);
    if (!premier?.decided_at) continue;
    const envoye = premier.decided_at;
    if (reponses.some((r) => r.compte_id === id && r.recu_at.getTime() > envoye.getTime())) continue;
    const jours = calendarDaysBetween(envoye, opts.now);
    const has = (t: string) => mine.some((p) => p.type === t);
    if (jours >= opts.appelJours && has("relance_prospection") && !has("appel_prospection")) out.push({ compte_id: id, type: "appel_prospection", depuis: jours });
    else if (jours >= opts.relanceJours && !has("relance_prospection")) out.push({ compte_id: id, type: "relance_prospection", depuis: jours });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exécution
// ---------------------------------------------------------------------------

export type ProspectionDeps = { llm?: Llm | null; now?: () => Date; env?: Env };

export type ProspectionSummary = {
  propositions: number;
  relances: number;
  appels: number;
  alertes: number;
  ecartes: number;
  appels_llm: number;
  mode_test: boolean;
  raisons_ecart: Record<string, number>;
  message: string;
};

export function toPast(r: Row): PastProspection {
  const p = parsePayload(r.payload);
  return {
    compte_id: str(r.compte_id),
    type: str(r.type),
    statut: str(r.statut),
    to: typeof p.to === "string" ? p.to.toLowerCase() : null,
    chaine: typeof p.chaine === "string" ? p.chaine : null,
    siege: p.siege === true,
    created_at: toDate(r.created_at),
    decided_at: toDate(r.decided_at),
  };
}

async function loadState(client: DbClient) {
  const [nouveaux, contactes, salles, contacts, actions, leads] = await Promise.all([
    run(client, "comptes_par_statut", { statut: "nouveau" }),
    run(client, "comptes_par_statut", { statut: "contacte" }),
    run(client, "salles_toutes"),
    run(client, "contacts_tous"),
    run(client, "actions_de_l_agent", { agent: "prospection" }),
    run(client, "leads_rattaches"),
  ]);
  const contactsBy = new Map<string, ContactRow[]>();
  for (const r of contacts) {
    const id = str(r.compte_id);
    contactsBy.set(id, [...(contactsBy.get(id) ?? []), mapContact(r)]);
  }
  const salleBy = new Map(salles.map((r) => [str(r.compte_id), mapSalle(r)]));
  return { nouveaux, contactes, salleBy, contactsBy, actions, leads };
}

export async function runProspection(client: DbClient, deps: ProspectionDeps = {}): Promise<ProspectionSummary> {
  const now = (deps.now ?? (() => new Date()))();
  const env = deps.env ?? process.env;
  const params = await getParams(client);
  const v = params.values;
  const st = await loadState(client);
  const s: ProspectionSummary = { propositions: 0, relances: 0, appels: 0, alertes: 0, ecartes: 0, appels_llm: 0, mode_test: prospectionTestMode(env), raisons_ecart: {}, message: "" };

  const past = st.actions.map(toPast);
  const pendingTypes = new Set(st.actions.filter((r) => str(r.statut) === "proposee").map((r) => `${str(r.compte_id)}|${str(r.type)}`));

  // 1. Suite de séquence (code seul).
  const opposes = new Set([...st.contactsBy.entries()].filter(([, cs]) => cs.length > 0 && cs.every((c) => c.opposition)).map(([id]) => id));
  const reponses = st.leads
    .map((r) => ({ compte_id: str(r.compte_id), recu_at: toDate(r.recu_at) }))
    .filter((r): r is { compte_id: string; recu_at: Date } => !!r.compte_id && !!r.recu_at);
  const contactesIds = st.contactes.map((r) => str(r.id));
  const follow = planFollowUps(contactesIds, past, reponses, opposes, { relanceJours: v.prospection_relance_jours, appelJours: v.prospection_appel_jours, now });
  for (const f of follow) {
    if (pendingTypes.has(`${f.compte_id}|${f.type}`)) continue;
    const compte = mapCompte(st.contactes.find((r) => str(r.id) === f.compte_id)!);
    const salle = st.salleBy.get(f.compte_id);
    const first = st.actions.find((r) => str(r.compte_id) === f.compte_id && str(r.type) === "email_prospection" && ["validee", "envoyee"].includes(str(r.statut)));
    const fp = first ? parsePayload(first.payload) : null;
    const contact = (st.contactsBy.get(f.compte_id) ?? []).find((c) => !c.opposition && c.email && c.email.toLowerCase() === String(fp?.to ?? "").toLowerCase());
    if (f.type === "relance_prospection") {
      if (!contact?.email || !fp) continue;
      const t = relanceText({ prenom: contact.prenom, nom: compte.nom, objet: String(fp.objet ?? "Ciao Energy") });
      await createAction(client, {
        agent: "prospection",
        type: "relance_prospection",
        compte_id: f.compte_id,
        now,
        payload: {
          titre: `Relance prospection : ${compte.nom}`,
          pourquoi: [`Premier email parti il y a ${f.depuis} jours, sans réponse (relance prévue à J+${v.prospection_relance_jours}).`, "Texte écrit par le code (aucun appel à l'IA)."],
          to: contact.email.toLowerCase(),
          contact_id: contact.id,
          objet: t.objet,
          corps: t.corps,
          chaine: salle?.chaine ?? null,
          siege: fp.siege === true,
          relance: true,
        },
      });
      s.relances++;
    } else {
      await createAction(client, {
        agent: "prospection",
        type: "appel_prospection",
        compte_id: f.compte_id,
        now,
        payload: {
          titre: `Appeler ${compte.nom}`,
          pourquoi: [
            `Aucune réponse ${f.depuis} jours après le premier email, malgré la relance (appel prévu à J+${v.prospection_appel_jours}).`,
            salle?.telephone ? `Téléphone : ${salle.telephone}.` : "Téléphone inconnu : le chercher sur le site de la salle.",
          ],
          telephone: salle?.telephone ?? null,
        },
      });
      s.appels++;
    }
  }

  // 2. Nouveaux premiers emails.
  const today = parisDay(now);
  const dejaAujourdhui = past.filter((p) => p.type === "email_prospection" && p.statut !== "erreur" && p.created_at && parisDay(p.created_at) === today).length;
  const candidats: Candidat[] = [];
  for (const r of st.nouveaux) {
    const compte = mapCompte(r);
    const salle = st.salleBy.get(compte.id);
    if (!salle) continue;
    candidats.push({ compte: { ...compte, score: (Number(r.score_profil) || 0) + (Number(r.score_signaux) || 0) }, salle: { ...salle, ville: compte.ville }, contacts: st.contactsBy.get(compte.id) ?? [] });
  }
  const { choisis, ecartes } = selectProspects(candidats, past, { maxJour: v.prospection_max_jour, dejaAujourdhui, centralisees: v.prospection_chaines_centralisees });
  s.ecartes = ecartes.length;
  for (const e of ecartes) {
    const k = e.raison.replace(/\(.*\)/, "").trim();
    s.raisons_ecart[k] = (s.raisons_ecart[k] ?? 0) + 1;
  }

  const llm = deps.llm === undefined ? getLlm(env) : deps.llm;
  if (choisis.length && !llm) {
    await createAlerte(client, { agent: "prospection", titre: "Prospection non rédigée : IA non configurée", raison: LLM_MISSING, now });
    s.alertes++;
    choisis.length = 0;
  }
  const model = modelFast(env);
  let spent = await spentToday(client, now);
  const offre = offreProText(params);
  for (const ch of choisis) {
    const c = ch.candidat;
    const ctx: ProspectionContext = {
      nom: c.compte.nom,
      ville: c.compte.ville,
      type_salle: c.salle.type_salle,
      prenom: ch.contact.prenom,
      siege: ch.siege,
      chaine: c.salle.chaine,
    };
    const prompt = buildProspectionPrompt(ctx);
    const estimate = estimateRequestCost(model, PROSPECTION_SYSTEM, prompt, prospectionOutputSchema, PROSPECTION_MAX_OUTPUT_TOKENS);
    const budget = checkBudget({ estimate, runBudget: v.budget_ia_run_usd, dayBudget: v.budget_ia_jour_usd, spentToday: spent });
    if (!budget.ok) {
      await createAlerte(client, { agent: "prospection", titre: "Prospection arrêtée : budget IA", raison: budget.raison, now });
      s.alertes++;
      break;
    }
    let out: ProspectionOutput;
    let usage: LlmUsage;
    s.appels_llm++;
    try {
      const r = await llm!({ agent: "prospection", model, system: PROSPECTION_SYSTEM, prompt, schema: prospectionOutputSchema, maxOutputTokens: PROSPECTION_MAX_OUTPUT_TOKENS });
      usage = { modele: r.model, tokens_in: r.tokensIn, tokens_out: r.tokensOut, cout_usd: r.costUsd, trace_id: r.traceId };
      spent += r.costUsd;
      const parsed = prospectionOutputSchema.safeParse(r.output);
      if (!parsed.success) {
        await createAlerte(client, { agent: "prospection", titre: `Réponse de l'IA illisible (${c.compte.nom})`, raison: "Sortie hors schéma.", compte_id: c.compte.id, now, llm: usage });
        s.alertes++;
        continue;
      }
      out = parsed.data;
    } catch (e) {
      const failed = failedCallUsage(e, model);
      spent += failed.cout_usd;
      await createAlerte(client, { agent: "prospection", titre: `Erreur de l'IA (${c.compte.nom})`, raison: e instanceof Error ? e.message : String(e), compte_id: c.compte.id, now, llm: failed });
      s.alertes++;
      continue;
    }
    const checked = checkProspectionMessage(out, offre);
    if (!checked.ok) {
      await createAlerte(client, {
        agent: "prospection",
        titre: `Email de prospection refusé (${c.compte.nom})`,
        raison: `Garde du code : ${checked.motifs.join(", ")}.`,
        compte_id: c.compte.id,
        now,
        llm: usage,
        extra: { brouillon_refuse: out },
      });
      s.alertes++;
      continue;
    }
    await createAction(client, {
      agent: "prospection",
      type: "email_prospection",
      compte_id: c.compte.id,
      now,
      llm: usage,
      payload: {
        titre: `Prospection : ${c.compte.nom}`,
        pourquoi: [
          `Choisie par le code : statut nouveau, email direct, score ${c.compte.score}.`,
          `Type ${c.salle.type_salle} → angle « ${ANGLES[c.salle.type_salle]} ».`,
          ch.siege ? `Chaîne à achats centralisés (${c.salle.chaine}) : seul email envoyé à cette chaîne, à faire suivre au siège.` : "Le gérant décide : email direct à la salle.",
          `Offre et signature ajoutées par le code${params.hypothese.prix_pro_ht ? " (prix pro : hypothèse)" : ""}.`,
          s.mode_test ? "Mode test : l'email partira vers la boîte de test, avec [TEST] dans l'objet." : "Mode réel : l'email partira à la salle.",
        ],
        to: ch.to,
        contact_id: ch.contact.id,
        objet: checked.objet,
        corps: checked.corps,
        type_salle: c.salle.type_salle,
        chaine: c.salle.chaine,
        siege: ch.siege,
        offre_hypothese: params.hypothese.prix_pro_ht,
      },
    });
    s.propositions++;
  }
  s.message =
    `${s.propositions} email(s) de prospection, ${s.relances} relance(s), ${s.appels} appel(s) proposés, ${s.alertes} alerte(s), ` +
    `${s.ecartes} salle(s) écartée(s)${s.mode_test ? " — mode test" : ""}.`;
  return s;
}
