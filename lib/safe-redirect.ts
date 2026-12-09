/** Chemin interne sûr pour une redirection après connexion (jamais d'URL externe ni « // »). */
export function safeInternalPath(from: unknown): string {
  if (typeof from !== "string") return "/";
  if (!from.startsWith("/") || from.startsWith("//") || from.startsWith("/\\") || from.startsWith("/login") || from.startsWith("/api")) return "/";
  return from;
}
