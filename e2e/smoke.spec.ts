import { expect, test } from "@playwright/test";
import { login, watchErrors } from "./helpers";
import { ROUTES } from "./routes";

test.describe("déconnecté", () => {
  for (const route of ROUTES) {
    test(`${route} → /login`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(route);
      await expect(page).toHaveURL(/\/login(\?|$)/);
      await expect(page.getByText("Choisir un profil", { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
});

test.describe("connecté (admin)", () => {
  test("les 11 écrans s'ouvrent, titre français, 0 erreur console", async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    for (const route of ROUTES) {
      await test.step(route, async () => {
        const res = await page.goto(route);
        expect(res?.status(), route).toBeLessThan(400);
        await expect(page).toHaveURL(new RegExp(`${route.replace(/[/-]/g, "\\$&")}$`));
        await expect(page).toHaveTitle(/Ciao Pro/);
        await expect(page.locator("main h1").first()).toBeVisible();
        await expect(page.getByText("Une erreur est survenue")).toHaveCount(0);
      });
    }
    expect(errors).toEqual([]);
  });

  test("mode sombre : la bascule pose la classe dark et survit au rechargement", async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    await page.goto("/dashboard");
    const html = page.locator("html");
    const before = (await html.getAttribute("class"))?.includes("dark") ?? false;
    await page.getByRole("button", { name: "Basculer le mode sombre" }).click();
    await expect(html).toHaveClass(before ? /^(?!.*\bdark\b)/ : /\bdark\b/);
    await page.reload();
    await expect(html).toHaveClass(before ? /^(?!.*\bdark\b)/ : /\bdark\b/);
    expect(errors).toEqual([]);
  });

  test("analyste sans base ni clé : la question renvoie un message clair (pas de plantage)", async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    await page.goto("/analyste");
    await page.getByRole("button", { name: "Combien de CA est à risque cette semaine ?" }).click();
    await page.getByRole("button", { name: "Demander" }).click();
    await expect(page.locator("main [role=alert]")).toContainText(/non configurée/);
    // Seule erreur console admise : le 503 attendu de /api/analyste.
    expect(errors.filter((e) => !/Failed to load resource.*503/.test(e))).toEqual([]);
  });

  test("POST /api/analyste sans session → 401", async ({ request }) => {
    const res = await request.post("/api/analyste", { data: { question: "Combien de comptes ?" } });
    expect(res.status()).toBe(401);
  });
});
