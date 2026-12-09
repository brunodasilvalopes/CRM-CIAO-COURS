import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { homeFor } from "@/lib/roles";

/** Accueil : redirige vers l'écran du rôle (commercial → Aujourd'hui, ops → Relances…). */
export default async function Home() {
  const session = await auth();
  if (!session?.user?.role) redirect("/login");
  redirect(homeFor(session.user.role));
}
