/**
 * Parcours de la démo de soutenance, contre une app branchée sur une vraie base de démo et une vraie clé IA :
 * lead CrossFit → réponse validée → 1re commande → relevé → relance de l'agent ops → analyste.
 * Sauté sans DATABASE_URL et clé IA (prérequis P2/P3) ; le cron demande aussi CRON_SECRET.
 * L'envoi d'email est simulé sans RESEND_API_KEY (« envoi simulé »).
 */
import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const ready = !!process.env.DATABASE_URL && !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);

test.describe("parcours démo", () => {
  test.skip(!ready, "Parcours réel : DATABASE_URL et clé IA requis (prérequis P2/P3).");

  test("lead → réponse validée → commande → relevé → relance → analyste, sans erreur console", async ({ page, request }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    const tag = Date.now().toString(36);
    const lieu = `Box Démo ${tag}`;

    // 1. Le gérant écrit via le formulaire public.
    const lead = await request.post("/api/leads", {
      data: {
        email: `gerant-${tag}@box-demo.example.com`,
        nom: "Sam Démo",
        message: `Bonjour, je gère ${lieu} à Lyon (CrossFit, 350 adhérents, comptoir à l'accueil). Comment travailler avec vous ?`,
      },
    });
    expect(lead.status()).toBe(201);
    const { compte_id: compteId } = await lead.json();
    expect(compteId).toBeTruthy();

    // 2. Validation en un clic dans /aujourdhui.
    await login(page);
    await page.goto("/aujourdhui");
    const carte = page.locator("article, li, section").filter({ hasText: lieu }).first();
    await expect(carte).toBeVisible();
    await carte.getByRole("button", { name: /Valider/ }).click();
    await expect(page.getByText(/envoy|simulé/i).first()).toBeVisible();

    // 3. Première commande puis relevé sur la fiche.
    await page.goto(`/comptes/${compteId}`);
    await page.locator("summary", { hasText: "Une commande" }).click(); // formulaires repliés sur la fiche
    await page.locator("#cartons").fill("4");
    await page.getByRole("button", { name: "Enregistrer la commande" }).click();
    await expect(page.getByText(/Commande/).first()).toBeVisible();
    if (!(await page.locator("#canettes_vendues").isVisible())) await page.locator("summary", { hasText: "Un relevé de stock" }).click();
    await page.locator("#canettes_vendues").fill("80");
    await page.locator("#stock_restant").fill("10");
    await page.getByRole("button", { name: "Enregistrer le relevé" }).click();
    await expect(page.getByText(/Relevé/).first()).toBeVisible();

    // 4. Passage du cron de l'agent ops.
    if (process.env.CRON_SECRET) {
      const cron = await request.get("/api/cron/ops", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
      expect(cron.status()).toBe(200);
      await page.goto("/relances");
      await expect(page.getByText(lieu)).toBeVisible();
    }

    // 5. Le CEO interroge l'analyste.
    await page.goto("/analyste");
    await page.locator("#question").fill("Combien de CA est à risque cette semaine ?");
    await page.getByRole("button", { name: "Demander" }).click();
    await expect(page.getByText("SQL exécuté", { exact: false })).toBeVisible({ timeout: 120_000 });

    expect(errors).toEqual([]);
  });
});
