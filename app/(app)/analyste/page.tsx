import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Analyste — Ciao Pro" };

export default function AnalystePage() {
  return <PagePlaceholder title={"Analyste"} description={"Questions en français sur les données, avec le SQL exécuté."} />;
}
