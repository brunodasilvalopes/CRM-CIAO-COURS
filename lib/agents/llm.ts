/**
 * Appel LLM injectable. En production : Vercel AI SDK (ai 7) + @ai-sdk/anthropic, sortie structurée Zod,
 * un span Langfuse par appel. En test : une fonction simulée de même signature (qui compte ses appels).
 * Sans ANTHROPIC_API_KEY : getLlm() renvoie null → l'agent crée une action `alerte` « IA non configurée ».
 */
import { z } from "zod";
import { withGeneration } from "../langfuse";
import { costUsd, estimateMaxCost, modelName } from "./pricing";

export type LlmRequest<T> = {
  agent: "revenue" | "ops" | "analyste";
  model: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
};

export type LlmResult<T> = { output: T; tokensIn: number; tokensOut: number; costUsd: number; traceId: string; model: string };

export type Llm = <T>(req: LlmRequest<T>) => Promise<LlmResult<T>>;

type Env = Record<string, string | undefined>;

export const DEFAULT_MODEL_FAST = "openai:gpt-5.4-mini";
export const DEFAULT_MODEL_SMART = "openai:gpt-5.4";

export function modelFast(env: Env = process.env): string {
  return env.MODEL_FAST || DEFAULT_MODEL_FAST;
}

export function modelSmart(env: Env = process.env): string {
  return env.MODEL_SMART || DEFAULT_MODEL_SMART;
}

export const LLM_MISSING = "IA non configurée : renseignez OPENAI_API_KEY ou ANTHROPIC_API_KEY (aucun appel effectué).";

export type LlmUsageNumbers = { tokensIn: number; tokensOut: number; costUsd: number };
const NO_USAGE: LlmUsageNumbers = { tokensIn: 0, tokensOut: 0, costUsd: 0 };

/** Erreur d'appel qui garde le coût et la trace pour agent_actions (un échec peut avoir consommé des tokens). */
export class LlmCallError extends Error {
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costUsd: number;
  constructor(
    message: string,
    readonly traceId: string,
    usage: LlmUsageNumbers = NO_USAGE,
  ) {
    super(message);
    this.tokensIn = usage.tokensIn;
    this.tokensOut = usage.tokensOut;
    this.costUsd = usage.costUsd;
  }
}

/** Usage porté par une erreur du AI SDK (ex. NoObjectGeneratedError.usage), sinon zéro. */
export function usageFromError(e: unknown, model: string): LlmUsageNumbers {
  const u = e && typeof e === "object" ? (e as { usage?: { inputTokens?: unknown; outputTokens?: unknown } }).usage : undefined;
  const tokensIn = typeof u?.inputTokens === "number" ? u.inputTokens : 0;
  const tokensOut = typeof u?.outputTokens === "number" ? u.outputTokens : 0;
  return { tokensIn, tokensOut, costUsd: costUsd(model, tokensIn, tokensOut) };
}

/** Usage à écrire dans l'alerte d'un appel en échec (zéro si l'erreur n'en porte pas). */
export function failedCallUsage(e: unknown, model: string): { modele: string; tokens_in: number; tokens_out: number; cout_usd: number; trace_id: string } {
  const isCall = e instanceof LlmCallError;
  return {
    modele: modelName(model),
    tokens_in: isCall ? e.tokensIn : 0,
    tokens_out: isCall ? e.tokensOut : 0,
    cout_usd: isCall ? e.costUsd : 0,
    trace_id: isCall ? e.traceId : "",
  };
}

/** Coût maximal estimé AVANT l'appel : système + message + schéma JSON de sortie (envoyé au modèle) + plafond de sortie. */
export function estimateRequestCost(model: string, system: string, prompt: string, schema: z.ZodType, maxOutputTokens: number): number {
  let schemaText = "";
  try {
    schemaText = JSON.stringify(z.toJSONSchema(schema));
  } catch {
    schemaText = "";
  }
  return estimateMaxCost(model, [system, prompt, schemaText], maxOutputTokens);
}

/** Vrai si une clé IA (OpenAI ou Anthropic) est configurée. */
export function llmConfigured(env: Env = process.env): boolean {
  return Boolean(env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY);
}

/** LLM réel, ou null sans clé. */
export function getLlm(env: Env = process.env): Llm | null {
  if (!llmConfigured(env)) return null;
  return async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
    const provider = req.model.includes(":") ? req.model.split(":")[0] : "anthropic";
    const { generateText, Output } = await import("ai");
    let factory: (name: string) => Parameters<typeof generateText>[0]["model"];
    if (provider === "openai") {
      if (!env.OPENAI_API_KEY) throw new LlmCallError("OPENAI_API_KEY absente pour un modèle openai.", "");
      const { createOpenAI } = await import("@ai-sdk/openai");
      const openai = createOpenAI({ apiKey: env.OPENAI_API_KEY });
      factory = (n) => openai(n);
    } else if (provider === "anthropic") {
      if (!env.ANTHROPIC_API_KEY) throw new LlmCallError("ANTHROPIC_API_KEY absente pour un modèle anthropic.", "");
      const { createAnthropic } = await import("@ai-sdk/anthropic");
      const anthropic = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
      factory = (n) => anthropic(n);
    } else {
      throw new LlmCallError(`Fournisseur non pris en charge : ${provider} (anthropic ou openai).`, "");
    }
    const name = modelName(req.model);
    let traceId = "";
    try {
      const { result, traceId: t } = await withGeneration(
        { name: `agent-${req.agent}`, model: name, input: { system: req.system, prompt: req.prompt }, metadata: { agent: req.agent } },
        async (end) => {
          const r = await generateText({
            model: factory(name),
            system: req.system,
            prompt: req.prompt,
            output: Output.object({ schema: req.schema }),
            maxOutputTokens: req.maxOutputTokens,
            maxRetries: 1,
          });
          const tokensIn = r.usage.inputTokens ?? 0;
          const tokensOut = r.usage.outputTokens ?? 0;
          const cost = costUsd(req.model, tokensIn, tokensOut);
          end({ output: r.output, tokensIn, tokensOut, costUsd: cost });
          return { output: r.output as T, tokensIn, tokensOut, costUsd: cost };
        },
      );
      traceId = t;
      return { ...result, traceId, model: name };
    } catch (e) {
      if (e instanceof LlmCallError) throw e;
      const t = e && typeof e === "object" && typeof (e as { langfuseTraceId?: unknown }).langfuseTraceId === "string" ? (e as { langfuseTraceId: string }).langfuseTraceId : traceId;
      throw new LlmCallError(e instanceof Error ? e.message : String(e), t, usageFromError(e, req.model));
    }
  };
}
