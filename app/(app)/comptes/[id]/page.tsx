import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Fiche compte — Ciao Pro" };

export default async function CompteFichePage({ params }: PageProps<"/comptes/[id]">) {
  const { id } = await params;
  return (
    <PagePlaceholder
      title="Fiche compte"
      description={`Compte ${id} : identité, score détaillé, contacts, frise commandes/relevés/activités, jours de stock.`}
    />
  );
}
