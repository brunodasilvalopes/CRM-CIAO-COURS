import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Relances — Ciao Pro" };

export default function RelancesPage() {
  return <PagePlaceholder title={"Relances"} description={"Comptes clients triés par jours de stock, avec la quantité suggérée."} />;
}
