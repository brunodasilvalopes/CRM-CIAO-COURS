"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/lib/auth";
import { safeInternalPath } from "@/lib/safe-redirect";
import { loadUsers } from "@/lib/users";

export type LoginState = { error?: string; email?: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const { error } = loadUsers();
  if (error) return { error, email };
  try {
    await signIn("credentials", {
      email,
      password: String(formData.get("password") ?? ""),
      redirectTo: safeInternalPath(formData.get("from")),
    });
    return {};
  } catch (e) {
    if (e instanceof AuthError) return { error: "Email ou mot de passe incorrect.", email }; // l'email reste dans le champ
    throw e; // la redirection de Next passe par une exception
  }
}
