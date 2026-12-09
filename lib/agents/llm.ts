/**
 * Appel LLM injectable. En production : Vercel AI SDK (ai 7) + @ai-sdk/anthropic, sortie structurée Zod,
 * un span Langfuse par appel. En test : une fonction simulée de même signature (qui compte ses appels).
 * Sans ANTHROPIC_API_KEY : getLlm() renvoie null → l'agent crée une action `alerte` « IA non configurée ».
 */
import type { z } from "zod";
import { withGeneration } from "../langfuse";
import { costUsd, modelName } from "./pricing";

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

export const DEFAULT_MODEL_FAST = "anthropic:claude-haiku-5-5";
export const DEFAULT_MODEL_SMART = "anthropic:claude-sonnet-5-5";

export function modelFast(env: Env = process.env): string {
  return env.MODEL_FAST || DEFAULT_MODEL_FAST;
}

export function modelSmart(env: Env = process.env): string {
  return env.MODEL_SMART || DEFAULT_MODEL_SMART;
}

export const LLM_MISSING = "IA non configurée : renseignez ANTHROPIC_API_KEY (aucun appel effectué).";

/** Erreur d'appel qui garde le coût et la trace pour agent_actions. */
export class LlmCallError extends Error {
  constructor(
    message: string,
    readonly traceId: string,
  ) {
    super(message);
  }
}

/** LLM réel, ou null sans clé. */
export function getLlm(env: Env = process.env): Llm | null {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
    const [provider] = req.model.split(":");
    if (req.model.includes(":") && provider !== "anthropic") {
      throw new LlmCallError(`Fournisseur non pris en charge : ${provider} (seul anthropic est branché).`, "");
    }
    const [{ generateText, Output }, { createAnthropic }] = await Promise.all([import("ai"), import("@ai-sdk/anthropic")]);
    const anthropic = createAnthropic({ apiKey });
    const name = modelName(req.model);
    let traceId = "";
    try {
      const { result, traceId: t } = await withGeneration(
        { name: `agent-${req.agent}`, model: name, input: { system: req.system, prompt: req.prompt }, metadata: { agent: req.agent } },
        async (end) => {
          const r = await generateText({
            model: anthropic(name),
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
      throw new LlmCallError(e instanceof Error ? e.message : String(e), traceId);
    }
  };
}
