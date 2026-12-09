/**
 * Traçage Langfuse par OpenTelemetry, actif seulement si LANGFUSE_PUBLIC_KEY et LANGFUSE_SECRET_KEY sont présents.
 *
 * D'après les types installés (@langfuse/otel 6.2, @opentelemetry/sdk-trace-base 2.12, @opentelemetry/api 1.9) :
 * un BasicTracerProvider enregistré globalement avec un LangfuseSpanProcessor (export « immediate », adapté au
 * serverless). Chaque appel LLM ouvre UN span « generation » qui porte les attributs `langfuse.*` et `gen_ai.*`
 * (noms tirés de l'enum LangfuseOtelSpanAttributes de @langfuse/core) ; l'id de trace OTel = id de trace Langfuse,
 * écrit dans agent_actions.trace_id. Sans clés : aucun span, trace_id vide.
 */
import { trace, SpanStatusCode, type Span } from "@opentelemetry/api";

type Env = Record<string, string | undefined>;

export function langfuseConfigured(env: Env = process.env): boolean {
  return !!env.LANGFUSE_PUBLIC_KEY && !!env.LANGFUSE_SECRET_KEY;
}

let provider: { forceFlush(): Promise<void> } | null = null;

/** Appelé une fois par instrumentation.ts (runtime Node) si les clés sont présentes. */
export async function initLangfuse(env: Env = process.env): Promise<boolean> {
  if (provider || !langfuseConfigured(env)) return !!provider;
  const [{ LangfuseSpanProcessor }, { BasicTracerProvider }] = await Promise.all([
    import("@langfuse/otel"),
    import("@opentelemetry/sdk-trace-base"),
  ]);
  const p = new BasicTracerProvider({
    spanProcessors: [
      new LangfuseSpanProcessor({
        publicKey: env.LANGFUSE_PUBLIC_KEY,
        secretKey: env.LANGFUSE_SECRET_KEY,
        baseUrl: env.LANGFUSE_BASE_URL || undefined,
        exportMode: "immediate",
      }),
    ],
  });
  trace.setGlobalTracerProvider(p);
  provider = p;
  return true;
}

export async function flushLangfuse(): Promise<void> {
  try {
    await provider?.forceFlush();
  } catch {
    // Le traçage ne doit jamais casser l'agent.
  }
}

export type GenerationInfo = {
  name: string;
  model: string;
  input: unknown;
  metadata?: Record<string, unknown>;
};

export type GenerationEnd = { output: unknown; tokensIn: number; tokensOut: number; costUsd: number };

/**
 * Exécute `fn` dans un span de génération Langfuse. Renvoie le résultat et l'id de trace (vide si le traçage
 * n'est pas initialisé). `fn` reçoit `end()` pour poser sortie, tokens et coût sur le span.
 */
export async function withGeneration<T>(
  info: GenerationInfo,
  fn: (end: (e: GenerationEnd) => void) => Promise<T>,
): Promise<{ result: T; traceId: string }> {
  if (!provider) return { result: await fn(() => {}), traceId: "" };
  const tracer = trace.getTracer("ciao-pro");
  return tracer.startActiveSpan(info.name, async (span: Span) => {
    span.setAttributes({
      "langfuse.trace.name": info.name,
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": info.model,
      "langfuse.observation.input": JSON.stringify(info.input),
      "langfuse.trace.metadata": JSON.stringify(info.metadata ?? {}),
      "gen_ai.request.model": info.model,
    });
    try {
      const result = await fn((e) => {
        span.setAttributes({
          "langfuse.observation.output": JSON.stringify(e.output),
          "langfuse.observation.usage_details": JSON.stringify({ input: e.tokensIn, output: e.tokensOut }),
          "langfuse.observation.cost_details": JSON.stringify({ total: e.costUsd }),
          "gen_ai.usage.input_tokens": e.tokensIn,
          "gen_ai.usage.output_tokens": e.tokensOut,
        });
      });
      return { result, traceId: span.spanContext().traceId };
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      // La trace existe même en échec : on la garde sur l'erreur pour l'écrire dans agent_actions.
      if (err && typeof err === "object") Object.assign(err, { langfuseTraceId: span.spanContext().traceId });
      throw err;
    } finally {
      span.end();
      await flushLangfuse();
    }
  });
}
