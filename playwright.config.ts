/**
 * Playwright. Par défaut : construit l'app et la lance en production locale sur le port 3124, avec un utilisateur
 * admin de test (mot de passe local, jamais en prod) et sans aucune clé : le smoke prouve redirections et écrans.
 * Contre la prod : E2E_BASE_URL=https://… E2E_EMAIL=… E2E_PASSWORD=… pnpm e2e (pas de serveur local).
 * Navigateur : le Chrome installé sur la machine (channel « chrome ») ; sinon `pnpm exec playwright install chromium`
 * puis E2E_CHANNEL=chromium.
 */
import { defineConfig, devices } from "@playwright/test";
import bcrypt from "bcryptjs";

const PORT = 3124;
const external = process.env.E2E_BASE_URL;

if (!external) {
  process.env.E2E_EMAIL ??= "admin-e2e@example.com";
  process.env.E2E_PASSWORD ??= "mot-de-passe-e2e-local";
}

const localUsers = JSON.stringify([
  { email: process.env.E2E_EMAIL, name: "Admin E2E", role: "admin", passwordHash: bcrypt.hashSync(process.env.E2E_PASSWORD ?? "", 8) },
]);

const channel = process.env.E2E_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    ...(channel === "chromium" ? {} : { channel }),
  },
  webServer: external
    ? undefined
    : {
        command: `pnpm build && pnpm start -p ${PORT}`,
        url: `http://localhost:${PORT}/login`,
        timeout: 240_000,
        reuseExistingServer: false,
        stdout: "ignore",
        stderr: "pipe",
        env: {
          TEAM_USERS_JSON: localUsers,
          AUTH_SECRET: "secret-e2e-local-uniquement-jamais-en-production",
          CRON_SECRET: "cron-e2e-local",
        },
      },
});
