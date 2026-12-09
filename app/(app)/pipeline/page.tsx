import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Pipeline — Ciao Pro" };

export default function PipelinePage() {
  return <PagePlaceholder title={"Pipeline"} description={"Kanban des 7 statuts, filtres responsable et segment."} />;
}
