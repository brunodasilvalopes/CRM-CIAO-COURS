import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/page-placeholder";

export const metadata: Metadata = { title: "Tableau de bord — Ciao Pro" };

export default function DashboardPage() {
  return <PagePlaceholder title={"Tableau de bord"} description={"KPI de la semaine, objectifs 2027, fuites de revenu, coût IA par compte signé."} />;
}
