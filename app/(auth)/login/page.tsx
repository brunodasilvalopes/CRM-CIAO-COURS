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
    <main className="dark flex flex-1 flex-col items-center justify-center gap-8 bg-black p-4 text-white">
      <div className="flex flex-col items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- logo SVG statique */}
        <img src="/brand/ciao-energy-blanc.svg" alt="Ciao Energy" width={180} height={65} className="h-16 w-auto" />
        <span className="rounded-sm bg-brand px-2 py-1 font-heading text-sm leading-none font-black text-black uppercase italic">Ciao Pro</span>
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="font-heading text-xl font-black uppercase italic">Choisir un profil</CardTitle>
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
