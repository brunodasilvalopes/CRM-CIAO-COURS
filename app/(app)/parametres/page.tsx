import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Paramètres — Ciao Pro" };

export default function ParametresPage() {
  return <PagePlaceholder title={"Paramètres"} description={"Grille pro, minimum de commande, délais, poids du score, historique des versions."} />;
}
