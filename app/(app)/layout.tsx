import { redirect } from "next/navigation";
import { NavRole } from "@/components/nav-role";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { auth, signOut } from "@/lib/auth";
import { navFor } from "@/lib/roles";

const ROLE_LABEL = { commercial: "Commercial", ops: "Ops", direction: "Direction", admin: "Admin" } as const;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.role) redirect("/login");
  const role = session.user.role;
  const items = navFor(role).map(({ href, label }) => ({ href, label }));

  async function logout() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <span className="font-semibold">Ciao Pro</span>
          <NavRole items={items} />
          <div className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {session.user.name ?? session.user.email} · {ROLE_LABEL[role]}
            </span>
            <ThemeToggle />
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Déconnexion
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
