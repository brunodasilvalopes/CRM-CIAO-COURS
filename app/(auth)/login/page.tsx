import type { Metadata } from "next";
import { connection } from "next/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeInternalPath } from "@/lib/safe-redirect";
import { loadUsers } from "@/lib/users";
import { chooseProfile } from "./actions";

export const metadata: Metadata = { title: "Choisir un profil — Ciao Pro" };

const ROLE_LABEL: Record<string, string> = {
  commercial: "Commercial",
  ops: "Ops",
  direction: "Direction",
  admin: "Admin",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  await connection(); // la liste des profils se lit à l'exécution, pas au build
  const { from } = await searchParams;
  const { users, error } = loadUsers();
  const target = safeInternalPath(Array.isArray(from) ? from[0] : from);
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Choisir un profil</CardTitle>
          <CardDescription>Ciao Pro — le CRM du canal pro de Ciao Energy</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {users.map((u) => (
            <form key={u.email} action={chooseProfile}>
              <input type="hidden" name="email" value={u.email} />
              <input type="hidden" name="from" value={target} />
              <Button type="submit" variant="outline" className="h-auto w-full justify-between py-3">
                <span className="font-medium">{u.name}</span>
                <span className="text-xs text-muted-foreground">{ROLE_LABEL[u.role] ?? u.role}</span>
              </Button>
            </form>
          ))}
        </CardContent>
      </Card>
    </main>
  );
}
