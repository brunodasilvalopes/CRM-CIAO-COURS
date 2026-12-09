import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Relevé — Ciao Pro" };

export default function RelevePage() {
  return <PagePlaceholder title={"Relevé"} description={"Formulaire mobile en 3 champs pour saisir un relevé de stock."} />;
}
