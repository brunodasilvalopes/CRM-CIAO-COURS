import { LogOut } from "lucide-react";
import { redirect } from "next/navigation";
import { NavRole } from "@/components/nav-role";
import { ThemeToggle } from "@/components/theme-toggle";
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
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <aside className="flex flex-col gap-4 border-b bg-sidebar p-3 md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0 md:p-4">
        <div className="flex items-center gap-2 px-2">
          <span className="grid size-7 place-items-center rounded-lg bg-accent-foreground text-xs font-bold text-white">C</span>
          <span className="font-semibold tracking-tight">Ciao Pro</span>
        </div>
        <NavRole items={items} />
        <div className="mt-auto hidden items-center gap-2 border-t px-2 pt-3 md:flex">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{session.user.name ?? session.user.email}</p>
            <p className="text-xs text-muted-foreground">{ROLE_LABEL[role]}</p>
          </div>
          <ThemeToggle />
          <form action={logout}>
            <button type="submit" title="Changer de profil" className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground">
              <LogOut className="size-4" aria-hidden />
              <span className="sr-only">Changer de profil</span>
            </button>
          </form>
        </div>
      </aside>
      <main className="w-full min-w-0 flex-1 px-4 py-6 md:px-10 md:py-8">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
