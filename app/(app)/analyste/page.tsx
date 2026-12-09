import type { Metadata } from "next";
import { AccessDenied } from "@/components/crm";
import { pageContext } from "@/lib/page";
import { AnalysteChat } from "./chat";

export const metadata: Metadata = { title: "Analyste — Ciao Pro" };

/** Chat avec l'agent analyste : chaque réponse montre le SQL exécuté, le tableau et un petit graphique si pertinent. */
export default async function AnalystePage() {
  const ctx = await pageContext("/analyste");
  if (!ctx.allowed) return <AccessDenied />;
  const manque: string[] = [];
  if (!process.env.CLICKHOUSE_URL || !process.env.CLICKHOUSE_READONLY_PASSWORD) manque.push("la base en lecture seule (CLICKHOUSE_URL, CLICKHOUSE_READONLY_PASSWORD)");
  if (!process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY) manque.push("la clé IA (OPENAI_API_KEY)");
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Analyste</h1>
      <p className="text-sm text-muted-foreground">
        Posez une question sur les comptes, commandes, relevés, leads ou coûts IA. L&apos;analyste lit la base en lecture seule et montre chaque requête exécutée.
      </p>
      {manque.length ? (
        <p role="status" className="rounded-lg border border-dashed p-3 text-sm">
          Analyste indisponible : il manque {manque.join(" et ")}. Les questions renverront un message d&apos;erreur explicite.
        </p>
      ) : null}
      <AnalysteChat />
    </div>
  );
}
