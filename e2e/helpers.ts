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
  await page.getByRole("button", { name: new RegExp(process.env.E2E_PROFILE ?? "Admin", "i") }).first().click();
  await expect(page).not.toHaveURL(/\/login/);
}
