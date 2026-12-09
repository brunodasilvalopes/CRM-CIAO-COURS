import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Agents — Ciao Pro" };

export default function AgentsPage() {
  return <PagePlaceholder title={"Agents"} description={"Runs des agents : statut, coût, latence, trace Langfuse."} />;
}
