/** Secret Auth.js (et des liens d'opposition) : AUTH_SECRET, ou secret de développement fixe hors production. */
const DEV_SECRET = "ciao-pro-secret-de-developpement-uniquement-jamais-en-production";

export function authSecret(env: Record<string, string | undefined> = process.env): string | undefined {
  if (env.AUTH_SECRET) return env.AUTH_SECRET;
  return env.NODE_ENV === "production" ? undefined : DEV_SECRET;
}
