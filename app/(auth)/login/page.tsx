import type { Metadata } from "next";
import { connection } from "next/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeInternalPath } from "@/lib/safe-redirect";
import { loadUsers } from "@/lib/users";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion — Ciao Pro" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  await connection(); // la configuration des utilisateurs se lit à l'exécution, pas au build
  const { from } = await searchParams;
  const { demo, error } = loadUsers();
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Connexion</CardTitle>
          <CardDescription>Ciao Pro — le CRM du canal pro de Ciao Energy</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <LoginForm from={safeInternalPath(Array.isArray(from) ? from[0] : from)} disabled={!!error} />
          {demo ? (
            <p className="text-xs text-muted-foreground">
              Mode démo (développement) : commercial@example.com, ops@example.com, direction@example.com ou
              admin@example.com, mot de passe « demo ».
            </p>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
