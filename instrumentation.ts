/**
 * Next.js : appelé une fois au démarrage du serveur. Branche Langfuse (OpenTelemetry) seulement si les clés
 * LANGFUSE_PUBLIC_KEY et LANGFUSE_SECRET_KEY sont présentes, et seulement dans le runtime Node.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.LANGFUSE_PUBLIC_KEY || !process.env.LANGFUSE_SECRET_KEY) return;
  const { initLangfuse } = await import("./lib/langfuse");
  await initLangfuse();
}
