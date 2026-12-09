import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Leads — Ciao Pro" };

export default function LeadsPage() {
  return <PagePlaceholder title={"Leads"} description={"Leads entrants : catégorie, délai de réponse, responsable."} />;
}
