/** Outils communs aux scripts `pnpm db:*` et `pnpm user:add` (exécutés par tsx). */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export type Io = { log: (m: string) => void; error: (m: string) => void };
export type Env = Record<string, string | undefined>;
export const consoleIo: Io = { log: (m) => console.log(m), error: (m) => console.error(m) };

export const MISSING_URL = "DATABASE_URL manquant : renseignez DATABASE_URL (et DATABASE_READONLY_URL) dans .env.local (voir .env.example).";

/** Vrai si le module est le point d'entrée du processus (et non importé par un test). */
export function isMain(moduleUrl: string): boolean {
  const entry = process.argv[1];
  return !!entry && pathToFileURL(path.resolve(entry)).href === moduleUrl;
}

/**
 * Lance la fonction principale d'un script : charge .env.local s'il existe, fixe le code de sortie,
 * et affiche une erreur inattendue en une ligne (jamais de trace de pile).
 */
export function runMain(main: () => Promise<number>): void {
  const envFile = path.resolve(".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e: unknown) => {
      console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    });
}
