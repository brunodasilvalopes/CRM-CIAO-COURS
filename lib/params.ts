/**
 * Paramètres métier (vue `parametres` = dernière version, cache 60 s). Sans base : valeurs par défaut.
 * Toute valeur réglable vit ici, jamais en dur dans le code.
 */
import { z } from "zod";
import { select, type DbClient } from "./db";
import { PARAM_DEFAULTS, type ParamKey } from "./params-defaults";

const num = z.coerce.number().refine(Number.isFinite);
const positive = num.refine((n) => n >= 0);
const intPos = positive.refine(Number.isInteger);

const SCHEMAS = {
  prix_pro_ht: positive,
  canettes_par_carton: intPos.refine((n) => n > 0),
  minimum_commande_cartons: intPos,
  delai_livraison_jours: intPos,
  securite_jours: intPos,
  couverture_cible_jours: intPos,
  suivi_sans_releve_jours: intPos.refine((n) => n > 0),
  seuil_a_risque_jours: intPos.refine((n) => n > 0),
  budget_ia_jour_usd: positive,
  budget_ia_run_usd: positive,
  score_poids: z.object({
    point_de_vente: positive,
    public_18_34: positive,
    sans_exclusivite: positive,
    plus_300: positive,
    segment_prioritaire: positive,
    deja_achete: positive,
    nous_a_ecrit: positive,
    recent_7j: positive,
    recommande: positive,
  }),
  score_seuils: z.object({ A: positive, B: positive }),
  prospection_max_jour: intPos,
  prospection_relance_jours: intPos.refine((n) => n > 0),
  prospection_appel_jours: intPos.refine((n) => n > 0),
  prospection_chaines_centralisees: z.array(z.string().min(1)),
} satisfies Record<ParamKey, z.ZodType>;

export type ParamValues = { [K in ParamKey]: z.infer<(typeof SCHEMAS)[K]> };

export type Params = {
  values: ParamValues;
  hypothese: Record<ParamKey, boolean>;
  /** « base » si au moins une valeur vient de la base. */
  source: "base" | "defauts";
  /** Clés dont la valeur en base est illisible (le défaut est utilisé). */
  invalid: ParamKey[];
};

export type ParamDbRow = { cle: string; valeur: string; hypothese: boolean | number | string };

const JSON_KEYS: ParamKey[] = ["score_poids", "score_seuils", "prospection_chaines_centralisees"];

export function parseValue(key: ParamKey, raw: string): { ok: true; value: unknown } | { ok: false } {
  let input: unknown = raw;
  if (JSON_KEYS.includes(key)) {
    try {
      input = JSON.parse(raw);
    } catch {
      return { ok: false };
    }
  } else if (raw.trim() === "") {
    return { ok: false };
  }
  const r = SCHEMAS[key].safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false };
}

function toBool(v: ParamDbRow["hypothese"]): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}

export function parseParams(rows: ParamDbRow[]): Params {
  const keys = Object.keys(PARAM_DEFAULTS) as ParamKey[];
  const values = {} as Record<ParamKey, unknown>;
  const hypothese = {} as Record<ParamKey, boolean>;
  for (const k of keys) {
    const d = parseValue(k, PARAM_DEFAULTS[k].valeur);
    if (!d.ok) throw new Error(`Défaut illisible pour ${k}`);
    values[k] = d.value;
    hypothese[k] = PARAM_DEFAULTS[k].hypothese;
  }
  const invalid: ParamKey[] = [];
  let fromDb = false;
  for (const row of rows) {
    if (!(row.cle in PARAM_DEFAULTS)) continue;
    const k = row.cle as ParamKey;
    const p = parseValue(k, String(row.valeur));
    if (!p.ok) {
      invalid.push(k);
      continue;
    }
    values[k] = p.value;
    hypothese[k] = toBool(row.hypothese);
    fromDb = true;
  }
  return { values: values as ParamValues, hypothese, source: fromDb ? "base" : "defauts", invalid };
}

const TTL_MS = 60_000;
let cache: { at: number; params: Params } | null = null;

export function clearParamsCache(): void {
  cache = null;
}

/** Paramètres courants : base (cache 60 s) ou défauts si la base n'est pas configurée. */
export async function getParams(client: DbClient | null, now: () => number = Date.now): Promise<Params> {
  if (!client) return parseParams([]);
  const t = now();
  if (cache && t - cache.at < TTL_MS) return cache.params;
  const rows = await select<ParamDbRow>(client, "SELECT cle, valeur, hypothese FROM ciao_pro.parametres");
  const params = parseParams(rows);
  cache = { at: t, params };
  return params;
}
