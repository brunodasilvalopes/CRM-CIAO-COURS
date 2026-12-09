"use server";

import { signIn } from "@/lib/auth";
import { safeInternalPath } from "@/lib/safe-redirect";

/** Connexion par choix du profil (aucun mot de passe). */
export async function chooseProfile(formData: FormData): Promise<void> {
  await signIn("credentials", {
    email: String(formData.get("email") ?? ""),
    redirectTo: safeInternalPath(formData.get("from")),
  });
}
