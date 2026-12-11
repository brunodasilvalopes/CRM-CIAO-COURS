/**
 * Agent analyste : une question en français → boucle d'outils (au plus 8 étapes) → réponse + SQL exécuté.
 * La boucle est menée par le CODE : à chaque étape le modèle (MODEL_SMART, sortie Zod) choisit UNE action
 * (describe_schema, run_readonly_sql ou repondre) ; le code exécute l'outil et lui renvoie le résultat.
 * Le tableau affiché est le vrai résultat de la dernière requête réussie (jamais recopié par le modèle) ;
 * le graphique n'est gardé que s'il pointe vers des colonnes de ce tableau, numériques pour y.
 * Budgets vérifiés avant CHAQUE étape ; le run est écrit dans agent_actions (type reponse_analyste).
 */
import { z } from "zod";
import { insertVersion, type DbClient } from "../db";
import { DB_MISSING } from "../data/comptes";
import { getParams } from "../params";
import { actionRow, spentToday } from "./actions";
import { checkBudget } from "./guards";
import { estimateRequestCost, getLlm, LLM_MISSING, LlmCallError, modelSmart, type Llm } from "./llm";
import { modelName } from "./pricing";
import { ANALYSTE_SYSTEM } from "./prompts";
import { ALLOWED_OBJECTS, describeSchema, runReadonlySql, SQL_ROW_LIMIT } from "./tools";

type Env = Record<string, string | undefined>;

export const ANALYSTE_MAX_STEPS = 8;
export const ANALYSTE_MAX_OUTPUT_TOKENS = 1000;
const HISTORY_ROWS = 50;
const ENTRY_MAX_CHARS = 6000;

export const READONLY_MISSING =
  "Base en lecture seule non configurée : renseignez DATABASE_READONLY_URL (rôle analyste).";

const graphiqueSchema = z.object({ type: z.enum(["bar", "line"]), x: z.string(), y: z.string() });

export const analysteStepSchema = z.object({
  action: z.enum(["describe_schema", "run_readonly_sql", "repondre"]),
  sql: z.string().nullable(),
  reponse: z.string().nullable(),
  graphique: graphiqueSchema.nullable(),
});
export type AnalysteStep = z.infer<typeof analysteStepSchema>;
export type Graphique = z.infer<typeof graphiqueSchema>;
export type Tableau = { colonnes: string[]; lignes: unknown[][] };

export type AnalysteResult =
  | {
      ok: true;
      reponse: string;
      tableau: Tableau | null;
      graphique: Graphique | null;
      requetes: string[];
      etapes: number;
      incomplet: boolean;
      cout_usd: number;
      trace_id: string;
      action_id: string;
    }
  | { ok: false; status: 400 | 429 | 502 | 503; error: string };

export type AnalysteDeps = {
  client: DbClient | null;
  readonly: DbClient | null;
  llm?: Llm | null;
  env?: Env;
  now?: () => Date;
  user?: string;
};

const QUESTION_MISSING = "Question manquante : envoyez { \"question\": \"…\" } (texte de 2 à 1000 caractères).";
const questionSchema = z.object({ question: z.string({ error: QUESTION_MISSING }).trim().min(2, "Question trop courte.").max(1000, "Question trop longue (1000 caractères au plus).") });

export const ANALYSTE_PROTOCOL = `Protocole (outils) : à chaque étape, renvoie UNE action.
- action "describe_schema" : colonnes et descriptions des objets autorisés.
- action "run_readonly_sql" avec sql : UNE requête SELECT ou WITH, uniquement sur ${ALLOWED_OBJECTS.join(", ")} (préfixe ciao_pro. facultatif), en SQL Postgres, sans commentaire ni point-virgule ; ${SQL_ROW_LIMIT} lignes au plus. Les tables donnent déjà l'état courant (dernière version). Dates : current_date, now(), date_trunc('week', x), x::date, (a::date - b::date) pour un écart en jours, interval '7 days' ; heure de Paris : x AT TIME ZONE 'Europe/Paris'.
- action "repondre" avec reponse (et graphique si pertinent : type bar ou line, x et y = noms de colonnes de ta DERNIÈRE requête réussie, y numérique ; sinon null). Le tableau affiché à l'utilisateur est le résultat de ta dernière requête réussie : n'y recopie pas les lignes.
Au plus ${ANALYSTE_MAX_STEPS} étapes. Les champs inutiles d'une action valent null.`;

const OBJETS = describeSchema()
  .map((o) => `- ${o.nom} : ${o.description}`)
  .join("\n");

function clip(s: string): string {
  return s.length > ENTRY_MAX_CHARS ? `${s.slice(0, ENTRY_MAX_CHARS)}… (tronqué)` : s;
}

function buildPrompt(question: string, history: string[], stepNo: number): string {
  return [
    `Question : ${question}`,
    `Objets autorisés :\n${OBJETS}`,
    history.length ? `Étapes précédentes :\n${history.join("\n\n")}` : "Aucune étape encore.",
    `Étape ${stepNo}/${ANALYSTE_MAX_STEPS}${stepNo === ANALYSTE_MAX_STEPS ? " : dernière étape, réponds maintenant (action repondre)." : "."}`,
  ].join("\n\n");
}

function validGraphique(g: Graphique | null, t: Tableau | null): Graphique | null {
  if (!g || !t || t.lignes.length === 0) return null;
  const xi = t.colonnes.indexOf(g.x);
  const yi = t.colonnes.indexOf(g.y);
  if (xi < 0 || yi < 0) return null;
  const numeric = t.lignes.every((l) => l[yi] === null || (l[yi] !== "" && Number.isFinite(Number(l[yi]))));
  return numeric ? g : null;
}

export async function askAnalyste(input: unknown, deps: AnalysteDeps): Promise<AnalysteResult> {
  const parsed = questionSchema.safeParse(input !== null && typeof input === "object" ? input : {}, { error: () => QUESTION_MISSING });
  if (!parsed.success) return { ok: false, status: 400, error: parsed.error.issues[0]?.message ?? "Question invalide." };
  const question = parsed.data.question;
  if (!deps.client) return { ok: false, status: 503, error: DB_MISSING };
  if (!deps.readonly) return { ok: false, status: 503, error: READONLY_MISSING };
  const env = deps.env ?? process.env;
  const llm = deps.llm === undefined ? getLlm(env) : deps.llm;
  if (!llm) return { ok: false, status: 503, error: LLM_MISSING };

  const client = deps.client;
  const now = (deps.now ?? (() => new Date()))();
  const started = Date.now();
  const model = modelSmart(env);
  const system = `${ANALYSTE_SYSTEM}\n\n${ANALYSTE_PROTOCOL}`;
  const params = await getParams(client);
  const spentDay = await spentToday(client, now);

  const history: string[] = [];
  const requetes: string[] = [];
  const traces: string[] = [];
  let tableau: Tableau | null = null;
  let tokensIn = 0;
  let tokensOut = 0;
  let cost = 0;
  let etapes = 0;
  let final: { reponse: string; graphique: Graphique | null; incomplet: boolean } | null = null;

  const record = async (statut: "envoyee" | "erreur", extra: Record<string, unknown>) => {
    const row = actionRow({
      agent: "analyste",
      type: "reponse_analyste",
      statut,
      now,
      payload: {
        titre: "Question à l'analyste",
        pourquoi: [question],
        question,
        requetes,
        etapes,
        demande_par: deps.user ?? null,
        duree_ms: Date.now() - started,
        traces,
        ...extra,
      },
      llm: { modele: modelName(model), tokens_in: tokensIn, tokens_out: tokensOut, cout_usd: cost, trace_id: traces[0] ?? "" },
    });
    await insertVersion(client, "agent_actions", [row]);
    return String(row.id);
  };

  let sqlTried = false;
  for (let stepNo = 1; stepNo <= ANALYSTE_MAX_STEPS && !final; stepNo++) {
    const prompt = buildPrompt(question, history, stepNo);
    const estimate = estimateRequestCost(model, system, prompt, analysteStepSchema, ANALYSTE_MAX_OUTPUT_TOKENS);
    const budget = checkBudget({
      estimate: cost + estimate,
      runBudget: params.values.budget_ia_run_usd,
      dayBudget: params.values.budget_ia_jour_usd,
      spentToday: spentDay,
    });
    if (!budget.ok) {
      if (etapes === 0) return { ok: false, status: 429, error: `${budget.raison} Aucun appel effectué.` };
      final = {
        reponse: `Analyse arrêtée avant la fin : ${budget.raison}${tableau ? " Le tableau montre le dernier résultat obtenu." : ""}`,
        graphique: null,
        incomplet: true,
      };
      break;
    }

    let out: AnalysteStep;
    try {
      const r = await llm({ agent: "analyste", model, system, prompt, schema: analysteStepSchema, maxOutputTokens: ANALYSTE_MAX_OUTPUT_TOKENS });
      out = r.output;
      tokensIn += r.tokensIn;
      tokensOut += r.tokensOut;
      cost += r.costUsd;
      if (r.traceId) traces.push(r.traceId);
    } catch (e) {
      if (e instanceof LlmCallError) {
        tokensIn += e.tokensIn;
        tokensOut += e.tokensOut;
        cost += e.costUsd;
        if (e.traceId) traces.push(e.traceId);
      }
      etapes++;
      const message = e instanceof Error ? e.message : String(e);
      await record("erreur", { erreur: message });
      return { ok: false, status: 502, error: `L'analyste a échoué (${message.slice(0, 200)}). Réessayez.` };
    }
    etapes++;

    if (out.action === "describe_schema") {
      history.push(clip(`[${stepNo}] describe_schema →\n${JSON.stringify(describeSchema())}`));
    } else if (out.action === "run_readonly_sql") {
      sqlTried = true;
      const sql = (out.sql ?? "").trim();
      const r = await runReadonlySql(deps.readonly, sql);
      if (r.ok) {
        requetes.push(r.sql);
        tableau = { colonnes: r.colonnes, lignes: r.lignes };
        const shown = r.lignes.slice(0, HISTORY_ROWS);
        history.push(
          clip(
            `[${stepNo}] run_readonly_sql : ${r.sql}\n→ ${r.lignes.length} ligne(s)${r.tronque ? " (tronqué à 200)" : ""}${shown.length < r.lignes.length ? `, ${shown.length} premières :` : " :"}\n` +
              JSON.stringify({ colonnes: r.colonnes, lignes: shown }),
          ),
        );
      } else {
        history.push(clip(`[${stepNo}] run_readonly_sql : ${sql || "(vide)"}\n→ ${r.raison}`));
      }
    } else {
      const reponse = (out.reponse ?? "").trim();
      if (!reponse) {
        history.push(`[${stepNo}] repondre → erreur : la réponse est vide, écris-la.`);
      } else if (!sqlTried && stepNo < ANALYSTE_MAX_STEPS) {
        // Règle « aucun chiffre inventé » tenue en code : pas de réponse avant d'avoir interrogé la base.
        history.push(`[${stepNo}] repondre → refusé : tu n'as exécuté aucune requête. Lance d'abord run_readonly_sql, puis réponds avec les chiffres obtenus.`);
      } else {
        final = { reponse, graphique: validGraphique(out.graphique, tableau), incomplet: false };
      }
    }
  }

  if (!final) {
    final = {
      reponse: `Je n'ai pas pu conclure en ${ANALYSTE_MAX_STEPS} étapes.${tableau ? " Le tableau montre le dernier résultat obtenu." : ""} Reformulez la question plus simplement.`,
      graphique: null,
      incomplet: true,
    };
  }
  const actionId = await record("envoyee", { reponse: final.reponse, incomplet: final.incomplet });
  return {
    ok: true,
    reponse: final.reponse,
    tableau,
    graphique: final.graphique,
    requetes,
    etapes,
    incomplet: final.incomplet,
    cout_usd: cost,
    trace_id: traces[0] ?? "",
    action_id: actionId,
  };
}
