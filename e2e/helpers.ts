import { expect, type Page } from "@playwright/test";

/** Erreurs console et exceptions de page, collectées pendant le test. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console : ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`exception : ${e.message}`));
  return errors;
}

export async function login(page: Page) {
  await page.goto("/login");
  await page.locator("#email").fill(process.env.E2E_EMAIL ?? "");
  await page.locator("#password").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
